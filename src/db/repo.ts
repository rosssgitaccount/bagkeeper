import { db, getMeta, setMeta } from './db';
import { write, type WriteContext } from './write';
import {
  BINDER_ID,
  INBOX_ID,
  WISHLIST_ID,
  SETTINGS_ID,
  defaultSettings,
  type Bag,
  type BagStatus,
  type Box,
  type BoxType,
  type Entry,
  type ImportBatch,
  type ImportSource,
  type ImportedEntryRef,
  type LocationType,
  type PullList,
  type SaleInfo,
  type Settings,
} from './types';
import { splitPrice } from '../sell/sale';
import { uuid } from '../lib/ids';
import { formatLabel } from '../lib/labels';
import { nextFreePosition, splitRowsByChunks } from '../import/allocator';
import type { AllocationPlan } from '../storage/model';
import { compareSlots, describeChunk, freeSpace, rowLimit } from '../storage/model';
import { planOverflow, type OverflowStep } from '../storage/overflow';
import type { ImportRow } from '../import/types';
import { computeSlotBags } from '../storage/slots';
import { newlyLowBags } from '../storage/health';
import type { SlotBag } from '../storage/model';
import { matchDecklist, planReturn, type InventoryItem, type MatchOptions } from '../pull/match';
import { missingToWish, planPullInto, type PullIntoPlan } from '../pull/pullInto';
import { parseTextList } from '../import/text';
import type { CachedCard } from './types';
import { renumberRow as planRenumber } from '../storage/planner';
import { nameKey } from '../lib/text';
import { bindersOf } from '../storage/binderDefs';
import { arrangeAll, arrangePart, fillPockets, movePocket, type ArrangeScope } from '../storage/binderSlots';
import type { SearchItem } from '../search/matcher';

// ---------------------------------------------------------------- settings

export async function getSettings(): Promise<Settings> {
  const s = await db.settings.get(SETTINGS_ID);
  return { ...defaultSettings(), ...(s ?? {}) };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings();
  return write((w) => w.put('settings', { ...current, ...patch, id: SETTINGS_ID }));
}

// ---------------------------------------------------------------- boxes

export const BOX_TYPES: { value: BoxType; label: string; rows: number }[] = [
  { value: 'monster3200', label: 'Monster 3200', rows: 4 },
  { value: 'shoebox1600', label: 'Shoebox 1600', rows: 2 },
  { value: 'box800', label: '800-count', rows: 1 },
  { value: 'custom', label: 'Custom', rows: 1 },
];

export async function createBox(input: { name?: string; type: BoxType; rows?: number; bagsPerRow?: number; rowBags?: Record<string, number>; notes?: string; number?: number }): Promise<Box> {
  const boxes = await db.boxes.toArray();
  const number = input.number ?? boxes.reduce((m, b) => Math.max(m, b.number), 0) + 1;
  if (boxes.some((b) => b.number === number)) throw new Error(`Box ${number} already exists`);
  const now = Date.now();
  const box: Box = {
    id: uuid(),
    number,
    name: input.name?.trim() || `Box ${number}`,
    type: input.type,
    rows: Math.max(1, input.rows ?? BOX_TYPES.find((t) => t.value === input.type)?.rows ?? 1),
    bagsPerRow: input.bagsPerRow,
    rowBags: input.rowBags,
    notes: input.notes,
    createdAt: now,
    updatedAt: now,
  };
  return write((w) => w.put('boxes', box), { label: `Create ${box.name}`, kind: 'box' });
}

export async function updateBox(id: string, patch: Partial<Box>): Promise<void> {
  if (patch.number !== undefined) {
    const clash = await db.boxes.where('number').equals(patch.number).first();
    if (clash && clash.id !== id) throw new Error(`Box number ${patch.number} is already used by ${clash.name}`);
  }
  await write(async (w) => {
    await w.update<Box>('boxes', id, patch);
  }, { label: 'Edit box', kind: 'box' });
}

/** Drops the tasks to move cards into places that are being deleted (they'd have nowhere to go). */
export async function clearTasksInto(w: WriteContext, destType: LocationType, destIds: string[]): Promise<void> {
  if (!destIds.length) return;
  const ids = new Set(destIds);
  const tasked = await db.entries.filter((e) => e.pendingMove?.destType === destType && ids.has(e.pendingMove.destId)).toArray();
  for (const e of tasked) {
    const cur = await w.get<Entry>('entries', e.id);
    if (cur) await w.put('entries', { ...cur, pendingMove: undefined });
  }
}

/** Deletes a box and its bags; cards in those bags go to the Inbox. */
export async function deleteBox(id: string): Promise<void> {
  const box = await db.boxes.get(id);
  if (!box) return;
  await write(async (w) => {
    const bags = await db.bags.where('boxId').equals(id).toArray();
    for (const bag of bags) await emptyBagInto(w, bag.id, 'inbox', INBOX_ID);
    await clearTasksInto(w, 'bag', bags.map((b) => b.id));
    await w.bulkRemove('bags', bags.map((b) => b.id));
    await w.remove('boxes', id);
  }, { label: `Delete ${box.name}`, kind: 'delete' });
}

// ---------------------------------------------------------------- bags

export async function labelFor(bag: Bag, settings?: Settings): Promise<string> {
  const s = settings ?? (await getSettings());
  const box = await db.boxes.get(bag.boxId);
  return formatLabel(s.labelFormat, box?.number ?? 0, bag.row, bag.position);
}

async function assertSlotFree(boxId: string, row: number, position: number, exceptId?: string) {
  const clash = await db.bags.where('[boxId+row+position]').equals([boxId, row, position]).first();
  if (clash && clash.id !== exceptId) throw new Error('A bag already uses that position');
}

export async function createBag(input: { boxId: string; row: number; position?: number; capacity?: number; nickname?: string; notes?: string }): Promise<Bag> {
  const box = await db.boxes.get(input.boxId);
  if (!box) throw new Error('Box not found');
  if (input.row < 1 || input.row > box.rows) throw new Error(`${box.name} has rows 1–${box.rows}`);
  const all = await db.bags.where('boxId').equals(input.boxId).toArray();
  const position = input.position ?? nextFreePosition(all, input.boxId, input.row);
  if (input.position === undefined) {
    const limit = rowLimit(box, (await getSettings()).maxBagsPerRow, input.row);
    if (limit && position > limit) throw new Error(`Row ${input.row} is full (${limit} bags). Use another row, or raise this row's limit.`);
  }
  await assertSlotFree(input.boxId, input.row, position);
  const now = Date.now();
  const bag: Bag = {
    id: uuid(),
    boxId: input.boxId,
    row: input.row,
    position,
    capacity: input.capacity,
    nickname: input.nickname,
    notes: input.notes,
    status: 'open',
    createdAt: now,
    updatedAt: now,
  };
  return write((w) => w.put('bags', bag), { label: 'Create bag', kind: 'bag' });
}

export async function updateBag(id: string, patch: Partial<Bag>, label = 'Edit bag'): Promise<void> {
  await write(async (w) => {
    await w.update<Bag>('bags', id, patch);
  }, { label, kind: 'bag' });
}

/**
 * Gives a bag order to stacks saved before bag order existed. Each import records its cards in
 * stack order, so that record decides the order (older imports first, then anything else by date
 * added). These stacks go in front of stacks that already have an order. Runs at startup and does
 * nothing once every bagged stack has an order. Not added to the undo history.
 */
export async function backfillBagOrder(): Promise<number> {
  const missing = (await db.entries.where('locationType').equals('bag').toArray()).filter((e) => e.bagSeq == null);
  if (!missing.length) return 0;
  const batches = (await db.importBatches.toArray()).filter((b) => !b.undone).sort((a, b) => a.date - b.date);
  const rank = new Map<string, [number, number]>();
  for (const b of batches) {
    b.entries.forEach((ref, i) => {
      if (!rank.has(ref.entryId)) rank.set(ref.entryId, [b.date, i]);
    });
  }
  const byBag = new Map<string, Entry[]>();
  for (const e of missing) byBag.set(e.locationId, [...(byBag.get(e.locationId) ?? []), e]);
  await write(async (w) => {
    for (const list of byBag.values()) {
      const key = (e: Entry) => rank.get(e.id) ?? [e.addedAt, Number.MAX_SAFE_INTEGER];
      list.sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
      for (let i = 0; i < list.length; i++) await w.put('entries', { ...list[i], bagSeq: i - list.length });
    }
  });
  return missing.length;
}

/**
 * Puts the stacks of a bag (or the Inbox) in the given front-to-back order: the first id is card 1.
 * Stacks not listed keep their place numbers; only the ones whose order changes are written.
 */
export async function setStackOrder(locationType: 'bag' | 'inbox', locationId: string, frontToBack: string[]): Promise<void> {
  await write(
    async (w) => {
      for (let i = 0; i < frontToBack.length; i++) {
        const e = await w.get<Entry>('entries', frontToBack[i]);
        if (e && e.locationType === locationType && e.locationId === locationId && e.bagSeq !== i + 1) await w.put('entries', { ...e, bagSeq: i + 1 });
      }
    },
    { label: 'Reorder cards', kind: 'move' },
  );
}

/**
 * Flips a bag's front-to-back order. `frontToBack` is the order currently shown (entry ids);
 * the last one becomes card 1.
 */
export async function reverseBagOrder(bagId: string, frontToBack: string[]): Promise<void> {
  await write(
    async (w) => {
      const n = frontToBack.length;
      for (let i = 0; i < n; i++) {
        const e = await w.get<Entry>('entries', frontToBack[i]);
        if (e && e.locationType === 'bag' && e.locationId === bagId) await w.put('entries', { ...e, bagSeq: n - i });
      }
    },
    { label: 'Reverse bag order', kind: 'move' },
  );
}

export async function setBagStatus(id: string, status: BagStatus): Promise<void> {
  // Marking full by hand sticks: the bag doesn't reopen when cards leave it.
  await updateBag(id, { status, reusable: false, keepFull: status === 'full' ? true : undefined }, `Mark bag ${status}`);
}

/** The open bags after this one (walking order) with room, for cards that don't fit. */
export async function followingBags(bagId: string): Promise<{ id: string; free: number }[]> {
  const slots = await loadSlotBags();
  const me = slots.find((s) => s.id === bagId);
  if (!me) return [];
  return slots
    .filter((s) => s.id !== bagId && s.status === 'open' && freeSpace(s) > 0 && compareSlots(s, me) > 0)
    .sort(compareSlots)
    .map((s) => ({ id: s.id, free: freeSpace(s) }));
}

/**
 * The bag is too full: keeps the first `keep` cards (from the front) and moves the rest out of the back,
 * into the following bags with room (filling each in turn, then the Inbox) or straight to the Inbox.
 * Optionally marks the bag full (it stays full) and remembers `keep` as its capacity. One undo step.
 */
export async function moveBagOverflow(bagId: string, keep: number, mode: 'next' | 'inbox', opts: { keepFull: boolean; setCapacity: boolean }): Promise<OverflowStep[]> {
  const bag = await db.bags.get(bagId);
  if (!bag) throw new Error('Bag not found');
  const stacks = (await db.entries.where('[locationType+locationId]').equals(['bag', bagId]).toArray()).sort(bagOrder);
  const targets = mode === 'next' ? await followingBags(bagId) : [];
  const { moves, steps } = planOverflow(stacks.map((e) => ({ entryId: e.id, quantity: e.quantity })), keep, targets, mode);
  const label = await labelFor(bag);
  const touched = [bagId, ...new Set(moves.filter((m) => m.destType === 'bag').map((m) => m.destId))];
  await withHealthCheck(touched, () =>
    write(async (w) => {
      for (const m of moves) {
        const e = await w.get<Entry>('entries', m.entryId);
        if (e) await moveQuantity(w, e, m.quantity, m.destType, m.destId);
      }
      // Bags that got filled up are marked full (they reopen when cards leave, like after an import).
      for (const t of targets) {
        const used = moves.filter((m) => m.destId === t.id).reduce((s, m) => s + m.quantity, 0);
        const b = used >= t.free ? await w.get<Bag>('bags', t.id) : undefined;
        if (b && b.status === 'open') await w.put('bags', { ...b, status: 'full' as const });
      }
      const fresh = await w.get<Bag>('bags', bagId);
      if (fresh)
        await w.put('bags', {
          ...fresh,
          ...(opts.keepFull ? { status: 'full' as const, keepFull: true, reusable: false } : {}),
          ...(opts.setCapacity && keep > 0 ? { capacity: keep } : {}),
        });
    }, { label: `Move the extra cards out of ${label}`, kind: 'move' }),
  );
  return steps;
}

/** Moves a bag to another box/row/position. Returns the old and new labels so the UI can warn. */
export async function moveBag(id: string, to: { boxId: string; row: number; position?: number }): Promise<{ oldLabel: string; newLabel: string }> {
  const bag = await db.bags.get(id);
  if (!bag) throw new Error('Bag not found');
  const box = await db.boxes.get(to.boxId);
  if (!box) throw new Error('Box not found');
  if (to.row < 1 || to.row > box.rows) throw new Error(`${box.name} has rows 1–${box.rows}`);
  const all = await db.bags.where('boxId').equals(to.boxId).toArray();
  const position = to.position ?? nextFreePosition(all.filter((b) => b.id !== id), to.boxId, to.row);
  await assertSlotFree(to.boxId, to.row, position, id);
  const settings = await getSettings();
  const oldLabel = await labelFor(bag, settings);
  const moved = { ...bag, boxId: to.boxId, row: to.row, position };
  await write((w) => w.put('bags', moved), { label: `Move bag ${oldLabel}`, kind: 'bag' });
  return { oldLabel, newLabel: formatLabel(settings.labelFormat, box.number, to.row, position) };
}

/** Moves every card out of a bag (and re-points reservations of pulled cards). */
async function emptyBagInto(w: WriteContext, bagId: string, destType: LocationType, destId: string) {
  const entries = (await db.entries.where('[locationType+locationId]').equals(['bag', bagId]).toArray()).sort(bagOrder);
  for (const e of entries) await moveQuantity(w, e, e.quantity, destType, destId);
  const reserved = await db.entries.where('originLocationId').equals(bagId).toArray();
  for (const e of reserved) await w.put('entries', { ...e, originLocationType: destType, originLocationId: destId });
}

export async function deleteBag(id: string, cards: 'inbox' | 'delete' = 'inbox'): Promise<void> {
  const bag = await db.bags.get(id);
  if (!bag) return;
  const label = await labelFor(bag);
  await withHealthCheck([], () =>
    write(async (w) => {
      if (cards === 'inbox') await emptyBagInto(w, id, 'inbox', INBOX_ID);
      else {
        const entries = await db.entries.where('[locationType+locationId]').equals(['bag', id]).toArray();
        await w.bulkRemove('entries', entries.map((e) => e.id));
        const reserved = await db.entries.where('originLocationId').equals(id).toArray();
        for (const e of reserved) await w.put('entries', { ...e, originLocationType: 'inbox', originLocationId: INBOX_ID });
      }
      await clearTasksInto(w, 'bag', [id]);
      await w.remove('bags', id);
    }, { label: `Delete bag ${label}`, kind: 'delete' }),
  );
}

/** Moves all cards from one bag into another (merge rule applies). */
export async function mergeBags(sourceId: string, destId: string, label?: string): Promise<void> {
  if (sourceId === destId) return;
  const [src, dst] = await Promise.all([db.bags.get(sourceId), db.bags.get(destId)]);
  if (!src || !dst) throw new Error('Bag not found');
  const settings = await getSettings();
  const srcLabel = await labelFor(src, settings);
  const dstLabel = await labelFor(dst, settings);
  await withHealthCheck([sourceId, destId], () =>
    write(async (w) => {
      await emptyBagInto(w, sourceId, 'bag', destId);
      const fresh = await w.get<Bag>('bags', sourceId);
      if (fresh && fresh.status === 'full') await w.put('bags', { ...fresh, status: 'open' });
    }, { label: label ?? `Merge ${srcLabel} → ${dstLabel}`, kind: 'move' }),
  );
}

/** Renumbers a row to close gaps. Returns the label changes to make physically. */
export async function renumberRow(boxId: string, row: number): Promise<{ bagId: string; from: string; to: string }[]> {
  const box = await db.boxes.get(boxId);
  if (!box) return [];
  const settings = await getSettings();
  const bags = (await db.bags.where('boxId').equals(boxId).toArray()).filter((b) => b.row === row);
  const changes = planRenumber(bags);
  if (!changes.length) return [];
  await write(async (w) => {
    for (const c of changes) {
      const bag = bags.find((b) => b.id === c.id)!;
      await w.put('bags', { ...bag, position: c.to });
    }
  }, { label: `Renumber ${box.name} row ${row}`, kind: 'bag' });
  return changes.map((c) => ({
    bagId: c.id,
    from: formatLabel(settings.labelFormat, box.number, row, c.from),
    to: formatLabel(settings.labelFormat, box.number, row, c.to),
  }));
}

// ---------------------------------------------------------------- entries & merge rule

/** Entries merge when the card, finish, condition, language and location match (and origin, for pulled cards). */
export function mergeKey(e: Pick<Entry, 'scryfallId' | 'finish' | 'condition' | 'language' | 'locationType' | 'locationId' | 'originLocationId'>): string {
  return [e.scryfallId, e.finish, e.condition, e.language, e.locationType, e.locationId, e.locationType === 'out' ? e.originLocationId ?? '' : ''].join('|');
}

export type NewEntryFields = Pick<Entry, 'scryfallId' | 'finish' | 'condition' | 'language'> &
  Partial<Pick<Entry, 'tags' | 'importBatchId' | 'purchasePrice' | 'notes' | 'originLocationType' | 'originLocationId' | 'addedAt'>>;

/** Front-to-back order of stacks inside a bag. */
export function bagOrder(a: Pick<Entry, 'bagSeq' | 'addedAt'>, b: Pick<Entry, 'bagSeq' | 'addedAt'>): number {
  return (a.bagSeq ?? 0) - (b.bagSeq ?? 0) || a.addedAt - b.addedAt;
}

/** Sequence number for a stack going in at the back of a bag (or the last pocket of the Binder). */
async function nextBagSeq(bagId: string, type: LocationType = 'bag'): Promise<number> {
  const here = await db.entries.where('[locationType+locationId]').equals([type, bagId]).toArray();
  return here.reduce((max, e) => Math.max(max, e.bagSeq ?? 0), 0) + 1;
}

/**
 * Adds copies to a location. If a stack with the same merge key exists there, its quantity is
 * incremented instead of creating a duplicate row.
 */
export async function addToLocation(
  w: WriteContext,
  fields: NewEntryFields,
  quantity: number,
  locationType: LocationType,
  locationId: string,
): Promise<{ entry: Entry; created: boolean }> {
  const probe = { ...fields, locationType, locationId };
  const key = mergeKey(probe);
  const here = await db.entries.where('[locationType+locationId]').equals([locationType, locationId]).toArray();
  const existing = here.find((e) => mergeKey(e) === key);
  if (locationType === 'out') await consumeDeckWishes(w, locationId, fields.scryfallId, quantity);
  if (existing) {
    const tags = fields.tags?.length ? [...new Set([...existing.tags, ...fields.tags])] : existing.tags;
    // A new copy joining a stack in a bag hasn't been checked yet, so the stack needs checking again.
    const entry = await w.put('entries', { ...existing, quantity: existing.quantity + quantity, tags, ...(locationType === 'bag' ? { checkedAt: 0 } : {}) });
    return { entry, created: false };
  }
  const entry: Entry = {
    id: uuid(),
    scryfallId: fields.scryfallId,
    locationType,
    locationId,
    quantity,
    finish: fields.finish,
    condition: fields.condition,
    language: fields.language || 'en',
    tags: fields.tags ?? [],
    addedAt: fields.addedAt ?? w.now,
    updatedAt: w.now,
    importBatchId: fields.importBatchId,
    purchasePrice: fields.purchasePrice,
    notes: fields.notes,
    originLocationType: locationType === 'out' ? fields.originLocationType : undefined,
    originLocationId: locationType === 'out' ? fields.originLocationId : undefined,
    bagSeq: locationType === 'bag' || locationType === 'binder' || locationType === 'inbox' ? await nextBagSeq(locationId, locationType) : undefined,
  };
  await w.put('entries', entry);
  return { entry, created: true };
}

/**
 * Cards arriving in a deck you're building fill its planned cards (same card, any printing; the exact
 * printing first), so they drop off the plan and the wishlist.
 */
async function consumeDeckWishes(w: WriteContext, deckId: string, scryfallId: string, quantity: number) {
  const wishes = await db.entries.where('[locationType+locationId]').equals(['wish', deckId]).toArray();
  if (!wishes.length) return;
  const [card, ...wishCards] = await db.cardCache.bulkGet([scryfallId, ...wishes.map((x) => x.scryfallId)]);
  const same = (c: CachedCard | undefined) => !!card && !!c && (card.oracle_id && c.oracle_id ? card.oracle_id === c.oracle_id : nameKey(card.name) === nameKey(c.name));
  const matches = wishes
    .map((x, i) => ({ x, exact: x.scryfallId === scryfallId, same: x.scryfallId === scryfallId || same(wishCards[i]) }))
    .filter((m) => m.same)
    .sort((a, b) => Number(b.exact) - Number(a.exact));
  let left = quantity;
  for (const { x } of matches) {
    if (left <= 0) break;
    const cur = await w.get<Entry>('entries', x.id);
    if (!cur) continue;
    const take = Math.min(left, cur.quantity);
    left -= take;
    if (take >= cur.quantity) await w.remove('entries', cur.id);
    else await w.put('entries', { ...cur, quantity: cur.quantity - take });
  }
}

/** Moves `quantity` copies of an entry to another location, merging with an existing stack there. */
export async function moveQuantity(
  w: WriteContext,
  entry: Entry,
  quantity: number,
  destType: LocationType,
  destId: string,
  origin?: { type: LocationType; id: string },
): Promise<Entry | undefined> {
  const qty = Math.min(quantity, entry.quantity);
  if (qty <= 0) return undefined;
  if (entry.locationType === destType && entry.locationId === destId) return entry;
  const fields: NewEntryFields = {
    scryfallId: entry.scryfallId,
    finish: entry.finish,
    condition: entry.condition,
    language: entry.language,
    tags: entry.tags,
    importBatchId: entry.importBatchId,
    purchasePrice: entry.purchasePrice,
    notes: entry.notes,
    addedAt: entry.addedAt,
    originLocationType: origin?.type,
    originLocationId: origin?.id,
  };
  if (qty >= entry.quantity) {
    if (destType === 'out') await consumeDeckWishes(w, destId, entry.scryfallId, qty);
    const probe = { ...entry, locationType: destType, locationId: destId, originLocationId: origin?.id };
    const here = await db.entries.where('[locationType+locationId]').equals([destType, destId]).toArray();
    const target = here.find((e) => e.id !== entry.id && mergeKey(e) === mergeKey(probe));
    if (target) {
      await w.remove('entries', entry.id);
      return w.put('entries', { ...target, quantity: target.quantity + qty, tags: [...new Set([...target.tags, ...entry.tags])] });
    }
    return w.put('entries', {
      ...entry,
      locationType: destType,
      locationId: destId,
      originLocationType: destType === 'out' ? origin?.type : undefined,
      originLocationId: destType === 'out' ? origin?.id : undefined,
      bagSeq: destType === 'bag' || destType === 'binder' || destType === 'inbox' ? await nextBagSeq(destId, destType) : undefined,
      binderSlots: undefined,
    });
  }
  await w.put('entries', { ...entry, quantity: entry.quantity - qty });
  const { entry: moved } = await addToLocation(w, fields, qty, destType, destId);
  return moved;
}

/** Bags touched by entries (for low-bag checks). */
async function bagsOfEntries(ids: string[]): Promise<string[]> {
  const entries = await db.entries.bulkGet(ids);
  const out = new Set<string>();
  for (const e of entries) {
    if (!e) continue;
    if (e.locationType === 'bag') out.add(e.locationId);
    if (e.originLocationType === 'bag' && e.originLocationId) out.add(e.originLocationId);
  }
  return [...out];
}

export async function moveEntries(moves: { entryId: string; quantity?: number }[], destType: LocationType, destId: string, label?: string): Promise<void> {
  const touched = await bagsOfEntries(moves.map((m) => m.entryId));
  let destLabel = destType === 'binder' ? 'Binder' : destType === 'out' ? (await db.pullLists.get(destId))?.name ?? 'deck' : 'Inbox';
  if (destType === 'bag') {
    const bag = await db.bags.get(destId);
    if (!bag) throw new Error('Bag not found');
    destLabel = await labelFor(bag);
  }
  const total = moves.length;
  await withHealthCheck([...touched, ...(destType === 'bag' ? [destId] : [])], () =>
    write(async (w) => {
      const fullBags = new Set<string>();
      // Keep the cards' front-to-back order when several stacks go into a bag together.
      const order = new Map((await db.entries.bulkGet(moves.map((m) => m.entryId))).filter((e): e is Entry => !!e).map((e) => [e.id, e]));
      const sorted = [...moves].sort((a, b) => {
        const ea = order.get(a.entryId);
        const eb = order.get(b.entryId);
        return ea && eb ? bagOrder(ea, eb) : 0;
      });
      for (const m of sorted) {
        const e = await w.get<Entry>('entries', m.entryId);
        if (!e) continue;
        if (e.locationType === 'bag') fullBags.add(e.locationId);
        // Into a deck: remember where the cards came from (cards already in a deck keep their origin).
        const origin = destType === 'out' ? (e.locationType === 'out' ? (e.originLocationType ? { type: e.originLocationType, id: e.originLocationId ?? '' } : undefined) : { type: e.locationType, id: e.locationId }) : undefined;
        const cleared = e.pendingMove ? await w.put('entries', { ...e, pendingMove: undefined }) : e;
        await moveQuantity(w, cleared, m.quantity ?? e.quantity, destType, destId, origin);
      }
      await reopenBags(w, [...fullBags]);
    }, { label: label ?? `Move ${total === 1 ? '1 stack' : `${total} stacks`} to ${destLabel}`, kind: 'move' }),
  );
  if (destType === 'bag') await setMeta('lastBagId', destId);
  if (destType === 'binder') await fillBinderPockets(destId);
}

// ---------------------------------------------------------------- binder pockets

/** The cards in a binder, with their card data (for layouts and share links). */
export async function binderItems(binderId: string, withWishes = false): Promise<SearchItem[]> {
  const entries = await db.entries.where('[locationType+locationId]').equals(['binder', binderId]).toArray();
  if (withWishes) entries.push(...(await db.entries.where('[locationType+locationId]').equals(['wish', binderId]).toArray()));
  const cards = await db.cardCache.bulkGet(entries.map((e) => e.scryfallId));
  return entries.map((entry, i) => ({ entry, card: cards[i], name: cards[i]?.name ?? '', nameNorm: '', groupKey: '', locationLabel: '', locSort: 0 }));
}

async function savePockets(changes: Map<string, number[]>, label?: string): Promise<number> {
  if (!changes.size) return 0;
  await write(async (w) => {
    for (const [id, slots] of changes) {
      const e = await w.get<Entry>('entries', id);
      if (e) await w.put('entries', { ...e, binderSlots: slots });
    }
  }, label ? { label, kind: 'move' } : {});
  return changes.size;
}

/** Gives pockets to binder cards that don't have one (holes first); nothing that has a pocket moves. */
export async function fillBinderPockets(binderId: string): Promise<number> {
  const binder = bindersOf(await getSettings()).find((b) => b.id === binderId);
  if (!binder) return 0;
  const items = await binderItems(binderId, true);
  // A card you wanted here has arrived: it takes the pocket you planned for it, and the wish is done.
  const wishes = items.filter((i) => i.entry.locationType === 'wish' && i.entry.binderSlots?.length);
  const fulfilled: string[] = [];
  const claimed = new Map<string, number[]>();
  for (const item of items) {
    if (item.entry.locationType === 'wish' || item.entry.binderSlots?.length) continue;
    const key = (i: SearchItem) => i.card?.oracle_id ?? i.card?.name ?? i.entry.scryfallId;
    const match = wishes.find((w) => !fulfilled.includes(w.entry.id) && w.entry.scryfallId === item.entry.scryfallId) ?? wishes.find((w) => !fulfilled.includes(w.entry.id) && key(w) === key(item));
    if (!match) continue;
    fulfilled.push(match.entry.id);
    claimed.set(item.entry.id, match.entry.binderSlots!.slice(0, 1));
  }
  const rest = items
    .filter((i) => !fulfilled.includes(i.entry.id))
    .map((i) => (claimed.has(i.entry.id) ? { ...i, entry: { ...i.entry, binderSlots: claimed.get(i.entry.id) } } : i));
  const changes = fillPockets(rest, binder);
  for (const [id, slots] of claimed) if (!changes.has(id)) changes.set(id, slots);
  if (!changes.size && !fulfilled.length) return 0;
  // Not an undo step of its own: undoing the move that brought the cards in also undoes this.
  await write(async (w) => {
    for (const [id, slots] of changes) {
      const e = await w.get<Entry>('entries', id);
      if (e) await w.put('entries', { ...e, binderSlots: slots });
    }
    for (const id of fulfilled) await w.remove('entries', id);
  });
  return changes.size + fulfilled.length;
}

/** Lays the whole binder out again in sort order (every card may change pocket). */
export async function rearrangeBinder(binderId: string): Promise<number> {
  const binder = bindersOf(await getSettings()).find((b) => b.id === binderId);
  if (!binder) return 0;
  const items = await binderItems(binderId, true);
  const all = arrangeAll(items, binder);
  for (const i of items) if (!all.has(i.entry.id)) all.set(i.entry.id, []);
  return savePockets(all, `Re-arrange ${binder.name}`);
}

/** Moves the card in one pocket to another (swapping when that pocket has a card). Undoable. */
export async function moveBinderPocket(binderId: string, from: number, to: number): Promise<number> {
  const binder = bindersOf(await getSettings()).find((b) => b.id === binderId);
  if (!binder) return 0;
  return savePockets(movePocket(await binderItems(binderId, true), binder, from, to), `Move a card in ${binder.name}`);
}

// ---------------------------------------------------------------- wishlist

/** Adds a card you want: to the wishlist, or planned in a binder pocket. */
export async function addWish(input: { scryfallId: string; quantity?: number; finish?: Entry['finish']; language?: string; binderId?: string; slot?: number; notes?: string; deckId?: string; anyPrinting?: boolean }): Promise<Entry> {
  const now = Date.now();
  const entry: Entry = {
    id: uuid(),
    scryfallId: input.scryfallId,
    locationType: 'wish',
    locationId: input.deckId ?? input.binderId ?? WISHLIST_ID,
    quantity: Math.max(1, input.quantity ?? 1),
    finish: input.finish ?? 'nonfoil',
    condition: 'NM',
    language: input.language ?? 'en',
    tags: [],
    addedAt: now,
    updatedAt: now,
    notes: input.notes,
    binderSlots: input.binderId && input.slot !== undefined ? [input.slot] : undefined,
    anyPrinting: input.anyPrinting || undefined,
  };
  return write((w) => w.put('entries', entry), { label: input.deckId ? 'Plan a card for a deck' : input.binderId ? 'Plan a card in a binder' : 'Add to wishlist', kind: 'add' });
}

export async function removeWish(id: string): Promise<void> {
  await write(async (w) => {
    const e = await w.get<Entry>('entries', id);
    if (e?.locationType === 'wish') await w.remove('entries', id);
  }, { label: 'Remove from wishlist', kind: 'delete' });
}

export async function updateWish(id: string, patch: Partial<Pick<Entry, 'quantity' | 'finish' | 'language' | 'notes' | 'scryfallId' | 'anyPrinting'>> & { deckId?: string | null }): Promise<void> {
  await write(async (w) => {
    const e = await w.get<Entry>('entries', id);
    if (e?.locationType !== 'wish') return;
    const { deckId, ...rest } = patch;
    const next: Entry = { ...e, ...rest, quantity: Math.max(1, rest.quantity ?? e.quantity) };
    // Moving a wish between the wishlist and a deck you're building (binder plans keep their pocket).
    if (deckId !== undefined && !e.binderSlots?.length) next.locationId = deckId || WISHLIST_ID;
    if (!next.anyPrinting) delete next.anyPrinting;
    await w.put('entries', next);
  }, { label: 'Edit wishlist card', kind: 'edit' });
}

/** Removes several wishes at once (one undo step). */
export async function removeWishes(ids: string[]): Promise<void> {
  await write(async (w) => {
    for (const id of ids) {
      const e = await w.get<Entry>('entries', id);
      if (e?.locationType === 'wish') await w.remove('entries', id);
    }
  }, { label: `Remove ${ids.length} from the wishlist`, kind: 'delete' });
}

/**
 * You got it: the wish becomes a card you own. Planned in a binder: it goes into that pocket; otherwise
 * into the Inbox (to bag like any new card).
 */
export async function fulfillWish(id: string, quantity?: number, got?: { scryfallId: string; finish: Entry['finish'] }): Promise<'binder' | 'inbox' | 'deck' | null> {
  const found = await db.entries.get(id);
  if (!found || found.locationType !== 'wish') return null;
  // "Any printing" wishes: the printing you actually got.
  const e = got ? { ...found, scryfallId: got.scryfallId, finish: got.finish } : found;
  const deck = e.locationId !== WISHLIST_ID ? await db.pullLists.get(e.locationId) : undefined;
  if (deck) {
    // Bought for a deck you're building: it goes straight into the deck (and off the plan).
    const qty = Math.max(1, Math.min(quantity ?? e.quantity, e.quantity));
    await write(async (w) => {
      // (Arriving in the deck takes it off the plan, whichever printing it is.)
      await addToLocation(w, { scryfallId: e.scryfallId, finish: e.finish, condition: e.condition, language: e.language, tags: [] }, qty, 'out', deck.id);
      if (deck.status !== 'active') await w.put('pullLists', { ...deck, status: 'active' as const });
    }, { label: `Got a card for ${deck.name}`, kind: 'add' });
    return 'deck';
  }
  const toBinder = e.locationId !== WISHLIST_ID;
  const dest = toBinder ? e.locationId : INBOX_ID;
  const seq = await nextBagSeq(dest, toBinder ? 'binder' : 'inbox');
  await write(async (w) => {
    const { anyPrinting: _any, ...owned } = e;
    await w.put('entries', { ...owned, locationType: toBinder ? 'binder' : 'inbox', locationId: dest, addedAt: w.now, bagSeq: seq, binderSlots: toBinder ? e.binderSlots : undefined });
  }, { label: 'Got a wishlist card', kind: 'add' });
  return toBinder ? 'binder' : 'inbox';
}

/** Lays out again one page or one section of a binder; every other card keeps its pocket. */
export async function rearrangeBinderPart(binderId: string, scope: ArrangeScope): Promise<number> {
  const binder = bindersOf(await getSettings()).find((b) => b.id === binderId);
  if (!binder) return 0;
  const label = 'page' in scope ? `Re-arrange page ${scope.page} of ${binder.name}` : `Re-arrange ${scope.section || 'cards'} in ${binder.name}`;
  return savePockets(arrangePart(await binderItems(binderId, true), binder, scope), label);
}

/** Bags that filled up go back to open when cards leave them (not ones marked full by hand). */
async function reopenBags(w: WriteContext, bagIds: string[]) {
  const settings = await getSettings();
  for (const id of bagIds) {
    const bag = await w.get<Bag>('bags', id);
    if (!bag || bag.status !== 'full' || bag.keepFull) continue;
    const entries = await db.entries.where('[locationType+locationId]').equals(['bag', id]).toArray();
    const reserved = await db.entries.where('originLocationId').equals(id).toArray();
    const count = entries.reduce((s, e) => s + e.quantity, 0) + reserved.reduce((s, e) => s + e.quantity, 0);
    const cap = bag.capacity ?? settings.defaultCapacity;
    if (count < cap) await w.put('bags', { ...bag, status: 'open' as const });
  }
}

export async function setEntryQuantity(entryId: string, quantity: number): Promise<void> {
  const touched = await bagsOfEntries([entryId]);
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const e = await w.get<Entry>('entries', entryId);
      if (!e) return;
      if (quantity <= 0) await w.remove('entries', entryId);
      else await w.put('entries', { ...e, quantity });
      if (quantity < e.quantity && e.locationType === 'bag') await reopenBags(w, [e.locationId]);
    }, { label: quantity <= 0 ? 'Remove cards' : 'Change quantity', kind: quantity <= 0 ? 'delete' : 'edit' }),
  );
}

export async function updateEntry(entryId: string, patch: Partial<Pick<Entry, 'finish' | 'condition' | 'language' | 'notes' | 'purchasePrice' | 'tags'>>): Promise<void> {
  await write(async (w) => {
    const e = await w.get<Entry>('entries', entryId);
    if (!e) return;
    const next = { ...e, ...patch };
    const here = await db.entries.where('[locationType+locationId]').equals([e.locationType, e.locationId]).toArray();
    const dup = here.find((x) => x.id !== e.id && mergeKey(x) === mergeKey(next));
    if (dup) {
      await w.remove('entries', e.id);
      await w.put('entries', { ...dup, quantity: dup.quantity + e.quantity, tags: [...new Set([...dup.tags, ...next.tags])] });
    } else await w.put('entries', next);
  }, { label: 'Edit cards', kind: 'edit' });
}

/**
 * Edits one stack in place: printing, finish, condition, language and/or quantity. If the result
 * matches another stack in the same place, the two are merged. Quantity 0 removes the stack.
 */
export async function editEntry(entryId: string, patch: Partial<Pick<Entry, 'scryfallId' | 'finish' | 'condition' | 'language' | 'quantity'>>): Promise<void> {
  const touched = await bagsOfEntries([entryId]);
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const e = await w.get<Entry>('entries', entryId);
      if (!e) return;
      const next: Entry = { ...e, ...patch };
      if (next.quantity <= 0) {
        await w.remove('entries', e.id);
      } else {
        const here = await db.entries.where('[locationType+locationId]').equals([e.locationType, e.locationId]).toArray();
        // In a bag (or the Inbox) a stack keeps its place even when it now matches another stack: the
        // card is physically where it is, so it's only joined with the other one when you move it there.
        const placed = e.locationType === 'bag' || e.locationType === 'inbox';
        const dup = placed ? undefined : here.find((x) => x.id !== e.id && mergeKey(x) === mergeKey(next));
        if (dup) {
          await w.remove('entries', e.id);
          // In a binder the edited card keeps its pocket(s) after joining the other stack.
          const binderSlots = dup.binderSlots || next.binderSlots ? [...(dup.binderSlots ?? []), ...(next.binderSlots ?? [])] : undefined;
          await w.put('entries', { ...dup, quantity: dup.quantity + next.quantity, tags: [...new Set([...dup.tags, ...next.tags])], ...(binderSlots ? { binderSlots } : {}) });
        } else await w.put('entries', next);
      }
      if (e.locationType === 'bag' && next.quantity < e.quantity) await reopenBags(w, [e.locationId]);
    }, { label: 'Edit card', kind: 'edit' }),
  );
}

/**
 * Changes the printing (and finish) of some copies, e.g. back to a precon's printings. A stack whose
 * copies go to different printings is split; in a deck or binder, stacks that end up the same are joined.
 * One undo step.
 */
export async function changePrintings(changes: { entryId: string; quantity: number; to: { scryfallId: string; finish: Entry['finish'] } }[], label = 'Change printings'): Promise<number> {
  if (!changes.length) return 0;
  const ids = [...new Set(changes.map((c) => c.entryId))];
  const touched = await bagsOfEntries(ids);
  let moved = 0;
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const places = new Set<string>();
      for (const id of ids) {
        const e = await w.get<Entry>('entries', id);
        if (!e) continue;
        const mine = changes.filter((c) => c.entryId === id);
        let rest = e.quantity;
        const parts: Entry[] = [];
        for (const c of mine) {
          const q = Math.min(c.quantity, rest);
          if (q <= 0) continue;
          rest -= q;
          moved += q;
          parts.push({ ...e, id: uuid(), quantity: q, scryfallId: c.to.scryfallId, finish: c.to.finish, binderSlots: undefined });
        }
        if (!parts.length) continue;
        // The stack itself keeps its id (and pockets) for its first part when nothing is left over.
        if (rest > 0) await w.put('entries', { ...e, quantity: rest });
        else parts[0] = { ...parts[0], id: e.id, binderSlots: e.binderSlots };
        for (const p of parts) await w.put('entries', p);
        if (e.locationType !== 'bag' && e.locationType !== 'inbox') places.add(`${e.locationType}|${e.locationId}`);
      }
      // Join stacks that are now the same (not in bags: those cards are physically apart).
      for (const place of places) {
        const [type, locId] = place.split('|');
        const here = await db.entries.where('[locationType+locationId]').equals([type, locId]).toArray();
        const current = (await Promise.all(here.map((x) => w.get<Entry>('entries', x.id)))).filter((x): x is Entry => !!x);
        const seen = new Map<string, Entry>();
        for (const x of current) {
          const k = mergeKey(x);
          const first = seen.get(k);
          if (!first) seen.set(k, x);
          else {
            const joined = { ...first, quantity: first.quantity + x.quantity, tags: [...new Set([...first.tags, ...x.tags])] };
            seen.set(k, joined);
            await w.put('entries', joined);
            await w.remove('entries', x.id);
          }
        }
      }
    }, { label, kind: 'edit' }),
  );
  return moved;
}

/**
 * Records a sale: one card, or several in one deal for one price (shared out by market value). The
 * copies leave your collection (out of their bag, binder or deck) and are kept as sold, with what they
 * went for. Returns the sale's id. One undo step.
 */
export async function sellCards(
  lines: { entryId: string; quantity: number; market: number; from?: string }[],
  input: { total: number; at: number; note?: string; currency: string },
): Promise<string> {
  const dealId = uuid();
  const use = lines.filter((l) => l.quantity > 0);
  const shares = splitPrice(input.total, use.map((l) => l.market));
  const dealCards = use.reduce((a, l) => a + l.quantity, 0);
  const touched = await bagsOfEntries(use.map((l) => l.entryId));
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const bags = new Set<string>();
      for (const [i, l] of use.entries()) {
        const e = await w.get<Entry>('entries', l.entryId);
        if (!e || e.locationType === 'wish' || e.locationType === 'sold') continue;
        const q = Math.min(l.quantity, e.quantity);
        if (q <= 0) continue;
        const sale: SaleInfo = { at: input.at, price: shares[i], dealTotal: input.total, dealCards, market: l.market || undefined, currency: input.currency, note: input.note?.trim() || undefined, from: l.from };
        const sold: Entry = { ...e, id: q === e.quantity ? e.id : uuid(), quantity: q, locationType: 'sold', locationId: dealId, sale, pendingMove: undefined, binderSlots: undefined, bagSeq: undefined, checkedAt: undefined, originLocationType: undefined, originLocationId: undefined };
        if (q < e.quantity) {
          const left: Entry = { ...e, quantity: e.quantity - q };
          // A binder stack with a pocket per copy gives up the pockets of the copies sold.
          if (e.binderSlots && e.binderSlots.length > 1) left.binderSlots = e.binderSlots.slice(0, left.quantity);
          await w.put('entries', left);
        }
        await w.put('entries', sold);
        if (e.locationType === 'bag') bags.add(e.locationId);
      }
      await reopenBags(w, [...bags]);
    }, { label: use.length === 1 ? 'Sell a card' : `Sell ${dealCards} cards`, kind: 'edit' }),
  );
  return dealId;
}

/** Changes what a sale went for, its date or note (the price is shared out again). */
export async function editSale(dealId: string, patch: { total?: number; at?: number; note?: string }): Promise<void> {
  const stacks = await db.entries.where('[locationType+locationId]').equals(['sold', dealId]).toArray();
  if (!stacks.length) return;
  const total = patch.total ?? stacks[0].sale!.dealTotal;
  const shares = splitPrice(total, stacks.map((s) => s.sale?.market ?? 0));
  await write(async (w) => {
    for (const [i, s] of stacks.entries()) {
      await w.put('entries', { ...s, sale: { ...s.sale!, dealTotal: total, price: shares[i], ...(patch.at ? { at: patch.at } : {}), ...(patch.note !== undefined ? { note: patch.note.trim() || undefined } : {}) } });
    }
  }, { label: 'Edit a sale', kind: 'edit' });
}

/** Takes a sale back: its cards go to the Inbox (to be bagged again), or are forgotten. */
export async function undoSale(dealId: string, to: 'inbox' | 'forget'): Promise<number> {
  const stacks = await db.entries.where('[locationType+locationId]').equals(['sold', dealId]).toArray();
  await write(async (w) => {
    for (const s of stacks) {
      if (to === 'forget') await w.remove('entries', s.id);
      else await w.put('entries', { ...s, locationType: 'inbox', locationId: INBOX_ID, sale: undefined, addedAt: Date.now() });
    }
  }, { label: to === 'inbox' ? 'Put sold cards back' : 'Forget a sale', kind: 'edit' });
  return stacks.reduce((a, s) => a + s.quantity, 0);
}

/**
 * Moves a stack in a bag (or the Inbox) to right behind another stack there (e.g. the same card in
 * another printing), so the same cards sit together. An identical stack takes the copies instead.
 * Returns the moved (or merged-into) stack's id.
 */
export async function moveStackNextTo(entryId: string, targetId: string): Promise<string | null> {
  const [e, target] = await Promise.all([db.entries.get(entryId), db.entries.get(targetId)]);
  if (!e || !target || e.id === target.id || e.locationType !== target.locationType || e.locationId !== target.locationId) return null;
  const here = (await db.entries.where('[locationType+locationId]').equals([e.locationType, e.locationId]).toArray()).filter((x) => x.id !== e.id).sort(bagOrder);
  const k = here.findIndex((x) => x.id === target.id);
  const after = here[k + 1];
  const tSeq = target.bagSeq ?? 0;
  const seq = after ? (tSeq + (after.bagSeq ?? tSeq + 1)) / 2 : tSeq + 1;
  const card = await db.cardCache.get(e.scryfallId);
  let result: string = e.id;
  await write(
    async (w) => {
      if (mergeKey(target) === mergeKey(e)) {
        await w.put('entries', { ...target, quantity: target.quantity + e.quantity, tags: [...new Set([...target.tags, ...e.tags])] });
        await w.remove('entries', e.id);
        result = target.id;
      } else await w.put('entries', { ...e, bagSeq: seq });
    },
    { label: `Move ${card?.name ?? 'a card'} next to the same card`, kind: 'move' },
  );
  return result;
}

/** Whether a stack in a bag has been checked card by card. */
export function isEntryChecked(e: Pick<Entry, 'checkedAt' | 'addedAt'>, bagLastCheckedAt?: number): boolean {
  if (e.checkedAt != null) return e.checkedAt > 0;
  return !!bagLastCheckedAt && e.addedAt <= bagLastCheckedAt;
}

/** Marks stacks as checked (not added to the undo history). */
export async function markEntriesChecked(entryIds: string[]): Promise<void> {
  if (!entryIds.length) return;
  await write(async (w) => {
    for (const id of entryIds) {
      const e = await w.get<Entry>('entries', id);
      if (e && e.checkedAt !== w.now) await w.put('entries', { ...e, checkedAt: w.now });
    }
  });
}

/** Removes one copy from each of the given stacks (a stack of 1 is removed entirely). */
export async function removeOneCopy(entryIds: string[]): Promise<void> {
  const touched = await bagsOfEntries(entryIds);
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const bags = new Set<string>();
      for (const id of entryIds) {
        const e = await w.get<Entry>('entries', id);
        if (!e) continue;
        if (e.quantity > 1) await w.put('entries', { ...e, quantity: e.quantity - 1 });
        else await w.remove('entries', id);
        if (e.locationType === 'bag') bags.add(e.locationId);
      }
      await reopenBags(w, [...bags]);
    }, { label: entryIds.length === 1 ? 'Remove one copy' : `Remove one copy of ${entryIds.length} cards`, kind: 'delete' }),
  );
}

/**
 * Changes some copies of a stack (e.g. one card of 4 was really foil). With `count` below the stack
 * size, copies `fromCopy`..`fromCopy + count - 1` (1 = the front copy) are split off into their own
 * stack at exactly that spot in the bag; copies behind them become a stack of their own. By default
 * the last copies change. Returns the ids of the stacks created or merged into, changed copies first.
 */
export async function editCopies(
  entryId: string,
  count: number,
  patch: Partial<Pick<Entry, 'scryfallId' | 'finish' | 'condition' | 'language'>>,
  fromCopy?: number,
): Promise<string[]> {
  const e = await db.entries.get(entryId);
  if (!e) return [];
  if (count >= e.quantity) {
    await editEntry(entryId, patch);
    return [entryId];
  }
  const created: string[] = [];
  await write(async (w) => {
    const cur = await w.get<Entry>('entries', entryId);
    if (!cur) return;
    const first = Math.max(1, Math.min(fromCopy ?? cur.quantity - count + 1, cur.quantity - count + 1));
    const before = first - 1;
    const after = cur.quantity - before - count;
    const here = (await db.entries.where('[locationType+locationId]').equals([cur.locationType, cur.locationId]).toArray()).sort(bagOrder);
    const idx = here.findIndex((x) => x.id === cur.id);
    const prev = here[idx - 1];
    const nextStack = here[idx + 1];
    const ordered = cur.bagSeq != null;
    const seq = cur.bagSeq ?? 0;
    const prevSeq = prev?.bagSeq ?? seq - 1;
    const nextSeq = nextStack?.bagSeq ?? seq + 1;
    const changed: Entry = { ...cur, ...patch, id: uuid(), quantity: count, updatedAt: w.now };
    // Where the changed copies go: in front of the stack if they were its front copies, else behind them.
    const changedSeq = before === 0 ? (prevSeq + seq) / 2 : (seq + nextSeq) / 2;
    if (ordered) changed.bagSeq = changedSeq;
    // An identical stack right next to that spot takes the copies instead of a new stack.
    const neighbour = before === 0 ? prev : after === 0 ? nextStack : undefined;
    if (neighbour && mergeKey(neighbour) === mergeKey(changed)) {
      await w.put('entries', { ...neighbour, quantity: neighbour.quantity + count });
      created.push(neighbour.id);
    } else {
      await w.put('entries', changed);
      created.push(changed.id);
    }
    if (before === 0) {
      // The rest of the stack stays where it is, behind the changed copies.
      await w.put('entries', { ...cur, quantity: after });
    } else {
      await w.put('entries', { ...cur, quantity: before });
      if (after > 0) {
        const back: Entry = { ...cur, id: uuid(), quantity: after, updatedAt: w.now, bagSeq: ordered ? (changedSeq + nextSeq) / 2 : undefined };
        await w.put('entries', back);
        created.push(back.id);
      }
    }
  }, { label: 'Edit card', kind: 'edit' });
  return created;
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, '-');
}

export async function setEntryTags(entryId: string, tags: string[]): Promise<void> {
  const clean = [...new Set(tags.map(normalizeTag).filter(Boolean))];
  await write(async (w) => {
    await w.update<Entry>('entries', entryId, { tags: clean });
  }, { label: 'Edit tags', kind: 'edit' });
}

export async function addTagToEntries(entryIds: string[], tag: string): Promise<void> {
  const t = normalizeTag(tag);
  if (!t) return;
  await write(async (w) => {
    for (const id of entryIds) {
      const e = await w.get<Entry>('entries', id);
      if (e && !e.tags.includes(t)) await w.put('entries', { ...e, tags: [...e.tags, t] });
    }
  }, { label: `Tag ${entryIds.length} stack(s) #${t}`, kind: 'edit' });
}

export async function deleteEntries(entryIds: string[]): Promise<void> {
  const touched = await bagsOfEntries(entryIds);
  await withHealthCheck(touched, () =>
    write(async (w) => {
      await w.bulkRemove('entries', entryIds);
      await reopenBags(w, touched);
    }, { label: `Delete ${entryIds.length} stack(s)`, kind: 'delete' }),
  );
}

// ---------------------------------------------------------------- health watch

type LowListener = (bags: SlotBag[]) => void;
const lowListeners = new Set<LowListener>();
export function onBagsBecameLow(fn: LowListener): () => void {
  lowListeners.add(fn);
  return () => lowListeners.delete(fn);
}

export async function loadSlotBags(bagIds?: string[]): Promise<SlotBag[]> {
  const settings = await getSettings();
  const [bags, boxes] = await Promise.all([bagIds ? db.bags.bulkGet(bagIds) : db.bags.toArray(), db.boxes.toArray()]);
  const present = bags.filter((b): b is Bag => Boolean(b));
  const ids = present.map((b) => b.id);
  const inBags = ids.length ? await db.entries.where('locationId').anyOf(ids).toArray() : [];
  const reserved = ids.length ? await db.entries.where('originLocationId').anyOf(ids).toArray() : [];
  return computeSlotBags(present, boxes, [...inBags, ...reserved.filter((e) => e.locationType === 'out')], settings.defaultCapacity);
}

/** Runs an action and notifies listeners about bags that dropped below the Low threshold because of it. */
export async function withHealthCheck<T>(bagIds: string[], fn: () => Promise<T>): Promise<T> {
  const ids = [...new Set(bagIds)];
  const before = ids.length ? new Map((await loadSlotBags(ids)).map((b) => [b.id, b])) : new Map<string, SlotBag>();
  const result = await fn();
  if (ids.length && lowListeners.size) {
    const settings = await getSettings();
    const after = await loadSlotBags(ids);
    const low = newlyLowBags(before, after, { lowPct: settings.lowPct, nearlyFullPct: settings.nearlyFullPct, countPulledAsInBag: settings.countPulledAsInBag });
    if (low.length) for (const fnL of lowListeners) fnL(low);
  }
  return result;
}

// ---------------------------------------------------------------- imports

export interface CommitRow {
  row: ImportRow;
  card: CachedCard;
}

export interface CommitImportInput {
  rows: CommitRow[];
  source: ImportSource;
  filename?: string;
  targetMode: string;
  /** Allocation for bag targets; omit to send everything to the Inbox. */
  plan?: AllocationPlan;
  /** Valuable cards that go straight to the binder (not part of the plan). */
  binderRows?: CommitRow[];
  /** Physical instruction for pulling the binder cards out of the stack. */
  binderInstruction?: string;
  /** Cards that go next to an identical card already in a bag (pulled out of the stack first). */
  twinRows?: (CommitRow & { bagId: string })[];
  twinInstruction?: string;
  unresolved?: number;
  skipped?: number;
}

/** Writes a whole import in one transaction and records an ImportBatch that can be undone later. */
export async function commitImport(input: CommitImportInput): Promise<ImportBatch> {
  const settings = await getSettings();
  const boxes = await db.boxes.toArray();
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const batchId = uuid();
  const binderRows = input.binderRows ?? [];
  const twinRows = input.twinRows ?? [];
  const bagCards = input.rows.reduce((s, r) => s + r.row.quantity, 0);
  const binderCards = binderRows.reduce((s, r) => s + r.row.quantity, 0);
  const twinCards = twinRows.reduce((s, r) => s + r.row.quantity, 0);
  const totalCards = bagCards + binderCards + twinCards;
  const batch = await write(async (w) => {
    const refs: ImportedEntryRef[] = [];
    const createdBagIds: string[] = [];
    const bagIdMap = new Map<string, string>();
    const instructions: string[] = [];
    const addRef = (entry: Entry, qty: number, created: boolean) => {
      const existing = refs.find((r) => r.entryId === entry.id);
      if (existing) existing.quantity += qty;
      else refs.push({ entryId: entry.id, quantity: qty, created });
    };
    const fieldsFor = (r: CommitRow): NewEntryFields => ({
      scryfallId: r.card.id,
      finish: r.row.finish,
      condition: r.row.condition,
      language: r.row.language,
      tags: r.row.tags,
      purchasePrice: r.row.purchasePrice,
      importBatchId: batchId,
    });

    if (binderRows.length) {
      for (const r of binderRows) {
        const { entry, created } = await addToLocation(w, fieldsFor(r), r.row.quantity, 'binder', BINDER_ID);
        addRef(entry, r.row.quantity, created);
      }
      instructions.push(input.binderInstruction ?? `${binderCards} cards → Binder`);
    }
    if (twinRows.length) {
      for (const r of twinRows) {
        const inBag = await db.entries.where('[locationType+locationId]').equals(['bag', r.bagId]).toArray();
        const bagCards = await db.cardCache.bulkGet(inBag.map((e) => e.scryfallId));
        const same = (c?: CachedCard) => (c ? c.oracle_id ?? nameKey(c.name) : '');
        // Next to an identical copy, else next to the same card in another printing.
        const twin =
          inBag.find((e) => e.scryfallId === r.card.id && e.finish === r.row.finish && e.language === r.row.language) ??
          inBag.find((_, i) => same(bagCards[i]) === same(r.card));
        const { entry, created } = await addToLocation(w, fieldsFor(r), r.row.quantity, 'bag', r.bagId);
        // A new stack (e.g. another condition) sits right behind its twin rather than at the back of the bag.
        if (created && twin && twin.id !== entry.id) await w.put('entries', { ...entry, bagSeq: (twin.bagSeq ?? 0) + 0.5 });
        addRef(entry, r.row.quantity, created);
      }
      for (const bagId of new Set(twinRows.map((r) => r.bagId))) {
        const bag = await w.get<Bag>('bags', bagId);
        if (!bag || bag.status !== 'open') continue;
        const here = await db.entries.where('[locationType+locationId]').equals(['bag', bagId]).toArray();
        const added = twinRows.filter((r) => r.bagId === bagId).reduce((s, r) => s + r.row.quantity, 0);
        // (entries read outside the write don't include this import's copies yet)
        const count = here.reduce((s, e) => s + e.quantity, 0) + added;
        if (count >= (bag.capacity ?? settings.defaultCapacity)) await w.put('bags', { ...bag, status: 'full' as const, reusable: false });
      }
      instructions.push(input.twinInstruction ?? `${twinCards} cards → next to the same card in their bags`);
    }
    if (!input.rows.length) {
      // everything went to the binder
    } else if (!input.plan) {
      for (const r of input.rows) {
        const { entry, created } = await addToLocation(w, fieldsFor(r), r.row.quantity, 'inbox', INBOX_ID);
        addRef(entry, r.row.quantity, created);
      }
      instructions.push(`${bagCards} cards → Inbox (place them later)`);
    } else {
      for (const nb of input.plan.newBags) {
        const bag: Bag = { id: uuid(), boxId: nb.boxId, row: nb.row, position: nb.position, status: 'open', createdAt: w.now, updatedAt: w.now };
        await assertSlotFree(nb.boxId, nb.row, nb.position);
        await w.put('bags', bag);
        bagIdMap.set(nb.tempId, bag.id);
        createdBagIds.push(bag.id);
      }
      const realId = (id: string) => bagIdMap.get(id) ?? id;
      const pieces = splitRowsByChunks(input.rows.map((r) => r.row.quantity), input.plan.chunks);
      for (const p of pieces) {
        const r = input.rows[p.rowIndex];
        const bagId = realId(input.plan.chunks[p.chunkIndex].bagId);
        const { entry, created } = await addToLocation(w, fieldsFor(r), p.quantity, 'bag', bagId);
        addRef(entry, p.quantity, created);
      }
      for (const chunk of input.plan.chunks) {
        const bagId = realId(chunk.bagId);
        const bag = await w.get<Bag>('bags', bagId);
        const box = bag ? boxById.get(bag.boxId) : undefined;
        const label = formatLabel(settings.labelFormat, box?.number ?? chunk.boxNumber, chunk.row, chunk.position);
        instructions.push(describeChunk(chunk, label));
        if (bag && chunk.fills && bag.status === 'open') await w.put('bags', { ...bag, status: 'full' as const, reusable: false });
        else if (bag?.reusable) await w.put('bags', { ...bag, reusable: false });
      }
    }
    const targetBagIds = [...new Set([...(input.plan ? input.plan.chunks.map((c) => bagIdMap.get(c.bagId) ?? c.bagId) : []), ...twinRows.map((r) => r.bagId)])];
    const record: ImportBatch = {
      id: batchId,
      source: input.source,
      filename: input.filename,
      date: w.now,
      counts: { lines: input.rows.length + binderRows.length, cards: totalCards, unresolved: input.unresolved ?? 0, skipped: input.skipped ?? 0, binder: binderCards },
      targetBagIds,
      targetMode: input.targetMode,
      instructions,
      entries: refs,
      createdBagIds,
      updatedAt: w.now,
    };
    await w.put('importBatches', record);
    return record;
  }, { label: `Import ${totalCards} cards`, kind: 'import' });
  const last = batch.targetBagIds[batch.targetBagIds.length - 1];
  if (last) await setMeta('lastBagId', last);
  if (input.source !== 'quickadd' && input.source !== 'demo') await setMeta('importsSinceBackup', (await getMeta<number>('importsSinceBackup', 0)) + 1);
  if (batch.counts.binder) await fillBinderPockets(BINDER_ID);
  return batch;
}

/**
 * Puts cards that are in the Inbox into bags following an allocation plan (the same plans imports use:
 * recommended, auto-fill, one bag, a new bag). `stacks` are in the order the plan was made for.
 * Creates the plan's new bags, marks bags it fills as full, and returns the physical instructions.
 */
export async function bagInboxCards(stacks: { entryId: string; quantity: number }[], plan: AllocationPlan): Promise<string[]> {
  const settings = await getSettings();
  const boxes = await db.boxes.toArray();
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const existingTargets = plan.chunks.filter((c) => c.kind !== 'new').map((c) => c.bagId);
  const total = stacks.reduce((s, x) => s + x.quantity, 0);
  let instructions: string[] = [];
  await withHealthCheck(existingTargets, () =>
    write(async (w) => {
      const bagIdMap = new Map<string, string>();
      for (const nb of plan.newBags) {
        const bag: Bag = { id: uuid(), boxId: nb.boxId, row: nb.row, position: nb.position, status: 'open', createdAt: w.now, updatedAt: w.now };
        await assertSlotFree(nb.boxId, nb.row, nb.position);
        await w.put('bags', bag);
        bagIdMap.set(nb.tempId, bag.id);
      }
      const realId = (id: string) => bagIdMap.get(id) ?? id;
      for (const p of splitRowsByChunks(stacks.map((x) => x.quantity), plan.chunks)) {
        const e = await w.get<Entry>('entries', stacks[p.rowIndex].entryId);
        if (e && e.locationType === 'inbox') await moveQuantity(w, e, p.quantity, 'bag', realId(plan.chunks[p.chunkIndex].bagId));
      }
      instructions = [];
      for (const chunk of plan.chunks) {
        const bagId = realId(chunk.bagId);
        const bag = await w.get<Bag>('bags', bagId);
        const box = bag ? boxById.get(bag.boxId) : undefined;
        instructions.push(describeChunk(chunk, formatLabel(settings.labelFormat, box?.number ?? chunk.boxNumber, chunk.row, chunk.position)));
        if (bag && chunk.fills && bag.status === 'open') await w.put('bags', { ...bag, status: 'full' as const, reusable: false });
        else if (bag?.reusable) await w.put('bags', { ...bag, reusable: false });
      }
      const last = plan.chunks[plan.chunks.length - 1];
      if (last) await setMeta('lastBagId', realId(last.bagId));
    }, { label: `Bag ${total} card${total === 1 ? '' : 's'} from the Inbox`, kind: 'move' }),
  );
  return instructions;
}

/** Reverses an import: removes created stacks, decrements merged ones and deletes bags it created if empty. */
export async function undoImport(batchId: string): Promise<void> {
  const batch = await db.importBatches.get(batchId);
  if (!batch || batch.undone) return;
  const touched = new Set<string>(batch.targetBagIds);
  await withHealthCheck([...touched].filter((id) => !batch.createdBagIds.includes(id)), () =>
    write(async (w) => {
      for (const ref of batch.entries) {
        const e = await w.get<Entry>('entries', ref.entryId);
        if (!e) continue;
        if (e.quantity - ref.quantity > 0) await w.put('entries', { ...e, quantity: e.quantity - ref.quantity });
        else await w.remove('entries', e.id);
      }
      // Stacks split off from imported ones later (partial moves) carry the batch id too.
      const leftovers = await db.entries.where('importBatchId').equals(batchId).toArray();
      await w.bulkRemove('entries', leftovers.filter((e) => batch.entries.every((r) => r.entryId !== e.id)).map((e) => e.id));
      for (const bagId of batch.createdBagIds) {
        const left = await db.entries.where('locationId').equals(bagId).count();
        const reserved = await db.entries.where('originLocationId').equals(bagId).count();
        if (!left && !reserved) await w.remove('bags', bagId);
      }
      await reopenBags(w, batch.targetBagIds.filter((id) => !batch.createdBagIds.includes(id)));
      await w.put('importBatches', { ...batch, undone: true });
    }, { label: `Undo import of ${batch.counts.cards} cards`, kind: 'import' }),
  );
}

// ---------------------------------------------------------------- pull lists

export async function inventoryFor(entries: Entry[], cards: Map<string, CachedCard>): Promise<InventoryItem[]> {
  const settings = await getSettings();
  const [bags, boxes] = await Promise.all([db.bags.toArray(), db.boxes.toArray()]);
  const bagById = new Map(bags.map((b) => [b.id, b]));
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const items: InventoryItem[] = [];
  for (const e of entries) {
    if (e.locationType === 'out') continue;
    const card = cards.get(e.scryfallId);
    if (!card) continue;
    let locSort = 1e9;
    let locationLabel = 'Inbox';
    if (e.locationType === 'binder') {
      locSort = 1e9 - 1;
      locationLabel = (settings.binders ?? []).find((b) => b.id === e.locationId)?.name ?? 'Binder';
    } else if (e.locationType === 'bag') {
      const bag = bagById.get(e.locationId);
      if (!bag) continue;
      const box = boxById.get(bag.boxId);
      locSort = (box?.number ?? 999) * 1e6 + bag.row * 1e3 + bag.position;
      locationLabel = formatLabel(settings.labelFormat, box?.number ?? 0, bag.row, bag.position);
    }
    items.push({
      entryId: e.id,
      scryfallId: e.scryfallId,
      name: card.name,
      setCode: card.set,
      collectorNumber: card.collector_number,
      finish: e.finish,
      condition: e.condition,
      language: e.language,
      quantity: e.quantity,
      locationType: e.locationType,
      locationId: e.locationId,
      locSort,
      locationLabel,
    });
  }
  return items;
}

async function loadInventory(): Promise<InventoryItem[]> {
  const entries = (await db.entries.toArray()).filter((e) => e.locationType !== 'wish' && e.locationType !== 'sold');
  const ids = [...new Set(entries.map((e) => e.scryfallId))];
  const cards = await db.cardCache.bulkGet(ids);
  const map = new Map<string, CachedCard>();
  cards.forEach((c) => c && map.set(c.id, c));
  return inventoryFor(entries, map);
}

/** Where a pulled list goes: a deck or cube ('out'), or a binder. */
export interface PullDest {
  type: 'out' | 'binder';
  id: string;
}
export type PullSource = 'bag' | 'inbox' | 'binder';

export interface PullIntoPreview extends PullIntoPlan {
  /** Where each picked stack is, in walking order. */
  where: Map<string, { label: string; locSort: number }>;
  /** Missing cards you do have, but in decks or cubes (those aren't taken apart). */
  inDecks: string[];
  /** Missing copies not yet on the destination's wishlist. */
  toWish: { quantity: number; name: string }[];
}

/** Matches a pasted list against your collection for "Pull a list in" (nothing changes yet). */
export async function previewPullInto(text: string, dest: PullDest, opts: MatchOptions & { sources: PullSource[]; choices?: Record<string, string> }): Promise<PullIntoPreview> {
  const parsed = parseTextList(text);
  const lines = parsed.rows.map((r) => ({ quantity: r.quantity, name: r.name, setCode: r.setCode, collectorNumber: r.collectorNumber, finish: r.finish }));
  const entries = (await db.entries.toArray()).filter((e) => e.locationType !== 'sold');
  const cardList = await db.cardCache.bulkGet([...new Set(entries.map((e) => e.scryfallId))]);
  const cards = new Map<string, CachedCard>();
  cardList.forEach((c) => c && cards.set(c.id, c));
  const atDest = entries.filter((e) => e.locationType === dest.type && e.locationId === dest.id);
  const destItems = (await inventoryFor(atDest.map((e) => ({ ...e, locationType: 'binder' as const })), cards)).map((i) => ({ ...i, locationType: dest.type }));
  // Copies already waiting in Tasks are spoken for; so is everything in decks.
  const usable = entries.filter((e) => opts.sources.includes(e.locationType as PullSource) && !e.pendingMove && !(e.locationType === dest.type && e.locationId === dest.id));
  const sources = await inventoryFor(usable, cards);
  const plan = planPullInto(lines, destItems, sources, opts, opts.choices);
  const where = new Map(sources.map((i) => [i.entryId, { label: i.locationLabel, locSort: i.locSort }]));
  const missingKeys = new Set(plan.missing.map((m) => nameKey(m.name)));
  const inDecks = [...new Set(entries.filter((e) => e.locationType === 'out' && !(dest.type === 'out' && e.locationId === dest.id) && missingKeys.has(nameKey(cards.get(e.scryfallId)?.name ?? ''))).map((e) => cards.get(e.scryfallId)!.name))].sort();
  const wanted = new Map<string, number>();
  for (const e of entries) {
    if (e.locationType !== 'wish' || e.locationId !== dest.id) continue;
    const k = nameKey(cards.get(e.scryfallId)?.name ?? '');
    wanted.set(k, (wanted.get(k) ?? 0) + e.quantity);
  }
  return { ...plan, where, inDecks, toWish: missingToWish(plan.missing, wanted, nameKey) };
}

/** Wanted cards for a binder (the binder's wishlist), in one undo step. */
export async function addBinderWishes(binderId: string, cards: DeckCardInput[]): Promise<number> {
  let n = 0;
  await write(async (w) => {
    for (const c of cards) {
      if (c.quantity <= 0) continue;
      await w.put('entries', {
        id: uuid(),
        scryfallId: c.fields.scryfallId,
        locationType: 'wish',
        locationId: binderId,
        quantity: c.quantity,
        finish: c.fields.finish,
        condition: 'NM',
        language: c.fields.language || 'en',
        tags: [],
        addedAt: w.now,
        updatedAt: w.now,
      } satisfies Entry);
      n += c.quantity;
    }
  }, { label: `Add ${cards.length === 1 ? '1 card' : `${cards.length} cards`} to a binder's wishlist`, kind: 'add' });
  return n;
}

export async function createPullList(input: { name: string; decklist: string; exactPrinting: boolean; ignoreBasics: boolean }): Promise<PullList> {
  const parsed = parseTextList(input.decklist);
  const inventory = await loadInventory();
  const result = matchDecklist(
    parsed.rows.map((r) => ({ quantity: r.quantity, name: r.name, setCode: r.setCode, collectorNumber: r.collectorNumber, finish: r.finish })),
    inventory,
    { exactPrinting: input.exactPrinting, ignoreBasics: input.ignoreBasics },
  );
  const now = Date.now();
  const list: PullList = {
    id: uuid(),
    name: input.name.trim() || 'Untitled deck',
    createdAt: now,
    updatedAt: now,
    decklist: input.decklist,
    exactPrinting: input.exactPrinting,
    ignoreBasics: input.ignoreBasics,
    lines: result.lines,
    picks: result.picks,
    missing: result.missing,
    status: 'active',
  };
  return write((w) => w.put('pullLists', list), { label: `Create pull list ${list.name}`, kind: 'pull' });
}

/** Recomputes picks that are not pulled yet (e.g. after new imports). */
export async function rematchPullList(id: string): Promise<void> {
  const list = await db.pullLists.get(id);
  if (!list) return;
  const parsed = parseTextList(list.decklist);
  const inventory = await loadInventory();
  const pulled = list.picks.filter((p) => p.pulled);
  const pulledByKey = new Map<string, number>();
  for (const p of pulled) pulledByKey.set(nameKey(p.name), (pulledByKey.get(nameKey(p.name)) ?? 0) + (p.pulledQuantity ?? p.quantity));
  const opts = { exactPrinting: list.exactPrinting, ignoreBasics: list.ignoreBasics };
  const grouped = matchDecklist(
    parsed.rows.map((r) => ({ quantity: r.quantity, name: r.name, setCode: r.setCode, collectorNumber: r.collectorNumber, finish: r.finish })),
    [],
    opts,
  ).lines;
  const remainingLines = grouped
    .map((l) => {
      const key = nameKey(l.name);
      const have = pulledByKey.get(key) ?? 0;
      const used = Math.min(have, l.quantity);
      pulledByKey.set(key, have - used);
      return { quantity: l.quantity - used, name: l.name, setCode: l.setCode, collectorNumber: l.collectorNumber, finish: l.finish ?? ('nonfoil' as const) };
    })
    .filter((l) => l.quantity > 0);
  const result = matchDecklist(remainingLines, inventory, opts);
  const missingByKey = new Map(result.missing.map((m) => [nameKey(m.name), m.quantity]));
  const lineState = grouped.map((l) => ({ ...l, found: l.quantity - (missingByKey.get(nameKey(l.name)) ?? 0) }));
  await write((w) => w.put('pullLists', { ...list, picks: [...pulled, ...result.picks], missing: result.missing, lines: lineState, status: 'active' as const }), {
    label: `Refresh pull list ${list.name}`,
    kind: 'pull',
  });
}

/** Checks or unchecks a pick: moves those copies to "Out: {deck}" (remembering their bag) or back. */
export async function setPickPulled(listId: string, pickIds: string[], pulled: boolean): Promise<{ short: number }> {
  const list = await db.pullLists.get(listId);
  if (!list) return { short: 0 };
  const picks = list.picks.filter((p) => pickIds.includes(p.id) && p.pulled !== pulled);
  if (!picks.length) return { short: 0 };
  const touched = [...new Set(picks.filter((p) => p.locationType === 'bag').map((p) => p.locationId))];
  let short = 0;
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const updated = new Map<string, (typeof list.picks)[number]>();
      for (const pick of picks) {
        if (pulled) {
          const source = await w.get<Entry>('entries', pick.sourceEntryId);
          const available = source && source.locationType === pick.locationType && source.locationId === pick.locationId ? source.quantity : 0;
          const qty = Math.min(available, pick.quantity);
          short += pick.quantity - qty;
          if (qty > 0 && source) await moveQuantity(w, source, qty, 'out', listId, { type: pick.locationType, id: pick.locationId });
          updated.set(pick.id, { ...pick, pulled: qty > 0, pulledQuantity: qty });
        } else {
          const qty = pick.pulledQuantity ?? pick.quantity;
          const outs = await db.entries.where('[locationType+locationId]').equals(['out', listId]).toArray();
          const out = outs.find(
            (e) => e.scryfallId === pick.scryfallId && e.finish === pick.finish && e.condition === pick.condition && e.language === pick.language && e.originLocationId === pick.locationId,
          );
          if (out) {
            const destExists = pick.locationType !== 'bag' || (await w.get<Bag>('bags', pick.locationId));
            await moveQuantity(w, out, qty, destExists ? pick.locationType : 'inbox', destExists ? pick.locationId : INBOX_ID);
          }
          updated.set(pick.id, { ...pick, pulled: false, pulledQuantity: undefined });
        }
      }
      const fresh = (await w.get<PullList>('pullLists', listId)) ?? list;
      await w.put('pullLists', { ...fresh, picks: fresh.picks.map((p) => updated.get(p.id) ?? p) });
    }, { label: `${pulled ? 'Pull' : 'Put back'} ${picks.length === 1 ? picks[0].name : `${picks.length} picks`} (${list.name})`, kind: 'pull' }),
  );
  return { short };
}

/** Returns every card that is out for a deck, to its original bags or to the Inbox. */
export async function returnDeck(listId: string, mode: 'original' | 'inbox'): Promise<number> {
  const list = await db.pullLists.get(listId);
  if (!list) return 0;
  const outs = await db.entries.where('[locationType+locationId]').equals(['out', listId]).toArray();
  const bagIds = new Set((await db.bags.toArray()).map((b) => b.id));
  const moves = planReturn(outs, bagIds, mode);
  let count = 0;
  await write(async (w) => {
    for (const m of moves) {
      const e = await w.get<Entry>('entries', m.entryId);
      if (!e) continue;
      count += e.quantity;
      await moveQuantity(w, e, e.quantity, m.destType, m.destId);
    }
    await w.put('pullLists', {
      ...list,
      status: 'returned' as const,
      returnedAt: w.now,
      picks: list.picks.map((p) => ({ ...p, pulled: false, pulledQuantity: undefined })),
    });
  }, { label: `Return ${list.name} (${mode === 'original' ? 'to original bags' : 'to Inbox'})`, kind: 'pull' });
  return count;
}

export async function deletePullList(listId: string): Promise<void> {
  const list = await db.pullLists.get(listId);
  if (!list) return;
  const outs = await db.entries.where('[locationType+locationId]').equals(['out', listId]).count();
  if (outs) throw new Error('Return the deck before deleting this pull list');
  const planned = await db.entries.where('[locationType+locationId]').equals(['wish', listId]).toArray();
  await write(async (w) => {
    for (const p of planned) await w.remove('entries', p.id);
    await clearTasksInto(w, 'out', [listId]);
    await w.remove('pullLists', listId);
  }, { label: `Delete ${list.kind === 'deck' ? 'deck' : 'pull list'} ${list.name}`, kind: 'delete' });
}

// ---------------------------------------------------------------- move tasks

/** Saves moves as tasks: nothing moves until you confirm the card has been moved. */
export async function planMoves(moves: { entryId: string; quantity?: number }[], destType: LocationType, destId: string): Promise<void> {
  await write(async (w) => {
    for (const m of moves) {
      const e = await w.get<Entry>('entries', m.entryId);
      if (!e) continue;
      await w.put('entries', { ...e, pendingMove: { destType, destId, quantity: Math.min(m.quantity ?? e.quantity, e.quantity), at: w.now } });
    }
  }, { label: `Add ${moves.length === 1 ? 'a move' : `${moves.length} moves`} to tasks`, kind: 'move' });
}

/** The cards have been moved by hand: apply each entry's pending move. */
export async function confirmMoves(entryIds: string[]): Promise<number> {
  const entries = (await db.entries.bulkGet(entryIds)).filter((e): e is Entry => !!e?.pendingMove);
  let n = 0;
  // Group by destination so each group is one move (one undo step per destination).
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const k = `${e.pendingMove!.destType}|${e.pendingMove!.destId}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  for (const list of groups.values()) {
    const { destType, destId } = list[0].pendingMove!;
    if (destType === 'bag' && !(await db.bags.get(destId))) throw new Error('The bag for this task no longer exists. Cancel the task and move the card again.');
    if (destType === 'out' && !(await db.pullLists.get(destId))) throw new Error('The deck for this task no longer exists. Cancel the task and move the card again.');
    await moveEntries(list.map((e) => ({ entryId: e.id, quantity: Math.min(e.pendingMove!.quantity, e.quantity) })), destType, destId);
    n += list.reduce((s, e) => s + Math.min(e.pendingMove!.quantity, e.quantity), 0);
  }
  return n;
}

export async function cancelMoves(entryIds: string[]): Promise<void> {
  await write(async (w) => {
    for (const id of entryIds) {
      const e = await w.get<Entry>('entries', id);
      if (e?.pendingMove) await w.put('entries', { ...e, pendingMove: undefined });
    }
  }, { label: 'Cancel move tasks', kind: 'move' });
}

// ---------------------------------------------------------------- my decks

export interface DeckCardInput {
  fields: NewEntryFields;
  quantity: number;
  /** The list named just the card (the printing is Scryfall's usual one): planned as any printing. */
  anyPrinting?: boolean;
}

/** Records a deck you already have built: its cards are added to the collection, out in this deck. */
export async function createDeck(input: { name: string; format?: string; decklist: string; cards: DeckCardInput[]; missing?: { quantity: number; name: string }[]; building?: boolean }): Promise<PullList> {
  const now = Date.now();
  const deck: PullList = {
    id: uuid(),
    kind: 'deck',
    name: input.name.trim() || 'Untitled deck',
    format: input.format?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
    decklist: input.decklist,
    exactPrinting: false,
    ignoreBasics: false,
    lines: [],
    picks: [],
    missing: input.missing ?? [],
    status: 'active',
  };
  await write(async (w) => {
    await w.put('pullLists', deck);
    if (input.building) await putDeckWishes(w, deck.id, input.cards);
    else for (const c of input.cards) if (c.quantity > 0) await addToLocation(w, c.fields, c.quantity, 'out', deck.id);
  }, { label: input.building ? `Start building ${deck.name}` : `Add deck ${deck.name}`, kind: 'import' });
  return deck;
}

/** Planned cards of a deck you're building (merged with the same printing already planned). */
async function putDeckWishes(w: WriteContext, deckId: string, cards: DeckCardInput[]) {
  const here = await db.entries.where('[locationType+locationId]').equals(['wish', deckId]).toArray();
  for (const c of cards) {
    if (c.quantity <= 0) continue;
    const same = here.find((x) => x.scryfallId === c.fields.scryfallId && x.finish === c.fields.finish);
    if (same) {
      same.quantity += c.quantity;
      await w.put('entries', { ...same });
      continue;
    }
    const entry: Entry = {
      id: uuid(),
      scryfallId: c.fields.scryfallId,
      locationType: 'wish',
      locationId: deckId,
      quantity: c.quantity,
      finish: c.fields.finish,
      condition: 'NM',
      language: c.fields.language || 'en',
      tags: [],
      addedAt: w.now,
      updatedAt: w.now,
      ...(c.anyPrinting ? { anyPrinting: true } : {}),
    };
    here.push(entry);
    await w.put('entries', entry);
  }
}

/** Plans more cards for a deck you're building (they don't have to be in your collection). */
export async function planDeckCards(deckId: string, cards: DeckCardInput[]): Promise<number> {
  const deck = await db.pullLists.get(deckId);
  if (!deck) throw new Error('Deck not found');
  await write((w) => putDeckWishes(w, deckId, cards), { label: `Plan ${cards.length === 1 ? '1 card' : `${cards.length} cards`} for ${deck.name}`, kind: 'add' });
  return cards.reduce((s, c) => s + Math.max(0, c.quantity), 0);
}

/** Adds new copies (not from the bags) to a deck. */
export async function addCardsToDeck(deckId: string, cards: DeckCardInput[], missing: PullList['missing'] = []): Promise<number> {
  const deck = await db.pullLists.get(deckId);
  if (!deck) throw new Error('Deck not found');
  let n = 0;
  await write(async (w) => {
    for (const c of cards) {
      if (c.quantity <= 0) continue;
      await addToLocation(w, c.fields, c.quantity, 'out', deckId);
      n += c.quantity;
    }
    await w.put('pullLists', { ...deck, status: 'active' as const, ...(missing.length ? { missing: [...(deck.missing ?? []), ...missing] } : {}) });
  }, { label: `Add ${cards.length === 1 ? '1 card' : `${cards.length} cards`} to ${deck.name}`, kind: 'import' });
  return n;
}

/** Moves copies from the bags / Binder / Inbox into a deck (remembering where they came from). */
export async function pullIntoDeck(deckId: string, entryId: string, quantity: number): Promise<void> {
  const deck = await db.pullLists.get(deckId);
  const e = await db.entries.get(entryId);
  if (!deck || !e || e.locationType === 'out' || e.locationType === 'wish') return;
  const touched = await bagsOfEntries([entryId]);
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const cur = await w.get<Entry>('entries', entryId);
      if (cur) await moveQuantity(w, cur, quantity, 'out', deckId, { type: cur.locationType, id: cur.locationId });
      if (deck.status !== 'active') await w.put('pullLists', { ...deck, status: 'active' as const });
    }, { label: `Move a card into ${deck.name}`, kind: 'move' }),
  );
}

/** Moves several of your copies into a deck at once ("Use my copies", pulling them now). One undo step. */
export async function pullManyIntoDeck(deckId: string, moves: { entryId: string; quantity: number }[]): Promise<number> {
  const deck = await db.pullLists.get(deckId);
  if (!deck || !moves.length) return 0;
  const touched = await bagsOfEntries(moves.map((m) => m.entryId));
  let n = 0;
  await withHealthCheck(touched, () =>
    write(async (w) => {
      for (const m of moves) {
        const cur = await w.get<Entry>('entries', m.entryId);
        if (!cur || cur.locationType === 'out' || cur.locationType === 'wish') continue;
        const q = Math.min(m.quantity, cur.quantity);
        if (q <= 0) continue;
        await moveQuantity(w, cur, q, 'out', deckId, { type: cur.locationType, id: cur.locationId });
        n += q;
      }
      if (deck.status !== 'active') await w.put('pullLists', { ...deck, status: 'active' as const });
    }, { label: `Move ${moves.reduce((t, m) => t + m.quantity, 0)} of your cards into ${deck.name}`, kind: 'move' }),
  );
  return n;
}

/** Takes copies out of a deck: back where they came from, to the Inbox, or out of the collection. */
export async function removeFromDeck(entryId: string, quantity: number, dest: 'original' | 'inbox' | 'delete'): Promise<void> {
  const e = await db.entries.get(entryId);
  if (!e || e.locationType !== 'out') return;
  if (dest === 'delete') {
    await setEntryQuantity(entryId, e.quantity - Math.min(quantity, e.quantity));
    return;
  }
  const bagIds = new Set((await db.bags.toArray()).map((b) => b.id));
  const [move] = planReturn([{ ...e, quantity: Math.min(quantity, e.quantity) }], bagIds, dest);
  const touched = move.destType === 'bag' ? [move.destId] : [];
  await withHealthCheck(touched, () =>
    write(async (w) => {
      const cur = await w.get<Entry>('entries', entryId);
      if (cur) await moveQuantity(w, cur, move.quantity, move.destType, move.destId);
    }, { label: `Take a card out of a deck`, kind: 'move' }),
  );
}

export async function updateDeck(id: string, patch: Partial<Pick<PullList, 'name' | 'format' | 'notes' | 'kind' | 'missing' | 'commander'>>): Promise<void> {
  const deck = await db.pullLists.get(id);
  if (!deck) return;
  await write((w) => w.put('pullLists', { ...deck, ...patch }), { label: patch.kind === 'deck' ? `Keep ${deck.name} as a deck` : `Edit deck ${deck.name}`, kind: 'pull' });
}

// ---------------------------------------------------------------- consolidation

export async function applyConsolidationStep(sourceBagId: string, destBagId: string): Promise<void> {
  const settings = await getSettings();
  const [src, dst] = await Promise.all([db.bags.get(sourceBagId), db.bags.get(destBagId)]);
  if (!src || !dst) throw new Error('Bag not found');
  const label = `Consolidate ${await labelFor(src, settings)} → ${await labelFor(dst, settings)}`;
  await mergeBags(sourceBagId, destBagId, label);
  const after = await loadSlotBags([destBagId]);
  const d = after[0];
  if (d && d.physical + d.reserved >= d.capacity) await updateBag(destBagId, { status: 'full' }, 'Mark bag full');
}

export async function markBagReusable(bagId: string): Promise<void> {
  await updateBag(bagId, { reusable: true, status: 'open' }, 'Mark bag empty & reusable');
}

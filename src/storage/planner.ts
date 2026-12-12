import {
  compareSlots,
  freeSpace,
  makeChunk,
  BOXES_FULL,
  slotWalker,
  rowLimit,
  occupied,
  proximity,
  tempBagId,
  type AllocationChunk,
  type AllocationPlan,
  type NewBagSpec,
  type PlannerOptions,
  type SlotBag,
  type SlotBox,
} from './model';
import { isLow, type Thresholds } from './health';

export interface RecommendOptions extends PlannerOptions {
  /** The bag used most recently (drives the same box/row preference). */
  lastBagId?: string;
  /** Where to open new bags when no existing bag has room. Defaults to the last bag's row. */
  newBagRow?: { boxId: string; row: number };
}

function byPreference(ref: SlotBag | undefined) {
  return (a: SlotBag, b: SlotBag) => proximity(a, ref) - proximity(b, ref) || compareSlots(a, b);
}

/**
 * "Recommended bags": top off existing partial bags first, then reuse empty bags, then open new bags.
 *  - If one partial bag can hold everything left, use the best fit (smallest gap that still holds it).
 *  - Otherwise top off the partial bag with the most room (fewest splits), then re-check.
 *  - Ties prefer the same box+row as the last used bag, then the same box, then lowest box/row/position.
 */
export function recommendPlacement(names: string[], bags: SlotBag[], boxes: SlotBox[], opts: RecommendOptions): AllocationPlan {
  const chunks: AllocationChunk[] = [];
  const newBags: NewBagSpec[] = [];
  const total = names.length;
  if (!total) return { chunks, newBags };
  const ref = bags.find((b) => b.id === opts.lastBagId);
  const pref = byPreference(ref);
  let used = 0;

  const partials = bags.filter((b) => b.status === 'open' && occupied(b) > 0 && freeSpace(b) > 0);
  while (used < total && partials.length) {
    const remaining = total - used;
    const fits = partials.filter((b) => freeSpace(b) >= remaining);
    let pick: SlotBag;
    if (fits.length) {
      pick = [...fits].sort((a, b) => freeSpace(a) - freeSpace(b) || pref(a, b))[0];
    } else {
      pick = [...partials].sort((a, b) => freeSpace(b) - freeSpace(a) || pref(a, b))[0];
    }
    const take = Math.min(freeSpace(pick), remaining);
    chunks.push(makeChunk(pick, 'topoff', occupied(pick), used, take, names));
    used += take;
    partials.splice(partials.indexOf(pick), 1);
  }

  // Empty bags (already labelled) are reused before any new position is created.
  const empties = bags
    .filter((b) => b.status === 'open' && occupied(b) === 0 && b.capacity > 0)
    .sort((a, b) => Number(Boolean(b.reusable)) - Number(Boolean(a.reusable)) || pref(a, b));
  for (const bag of empties) {
    if (used >= total) break;
    const take = Math.min(bag.capacity, total - used);
    chunks.push(makeChunk(bag, 'reuse', 0, used, take, names));
    used += take;
  }

  if (used < total) {
    if (!boxes.length) throw new Error('Create a box before importing into bags.');
    const sortedBoxes = [...boxes].sort((a, b) => a.number - b.number);
    const rowRef = opts.newBagRow ?? (ref ? { boxId: ref.boxId, row: ref.row } : { boxId: sortedBoxes[0].id, row: 1 });
    const boxById = new Map(boxes.map((b) => [b.id, b]));
    const taken = new Set(bags.map((b) => `${b.boxId}|${b.row}|${b.position}`));
    let maxPos = 0;
    for (const b of bags) if (b.boxId === rowRef.boxId && b.row === rowRef.row) maxPos = Math.max(maxPos, b.position);
    let cursor = { boxId: rowRef.boxId, row: rowRef.row, position: maxPos + 1 };
    const step = slotWalker(boxes, opts.maxBagsPerRow);
    const startLimit = rowLimit(boxById.get(cursor.boxId), opts.maxBagsPerRow, cursor.row);
    if (startLimit && cursor.position > startLimit) {
      const next = step({ ...cursor, position: cursor.position - 1 });
      if (!next) throw new Error(BOXES_FULL);
      cursor = next;
    }
    let guard = 0;
    while (used < total) {
      if (++guard > 100000) throw new Error('No room for new bags.');
      if (!taken.has(`${cursor.boxId}|${cursor.row}|${cursor.position}`)) {
        const box = boxById.get(cursor.boxId)!;
        const spec: NewBagSpec = { tempId: tempBagId(), boxId: box.id, boxNumber: box.number, row: cursor.row, position: cursor.position, capacity: opts.defaultCapacity };
        newBags.push(spec);
        taken.add(`${cursor.boxId}|${cursor.row}|${cursor.position}`);
        const take = Math.min(spec.capacity, total - used);
        chunks.push(makeChunk({ id: spec.tempId, ...spec }, 'new', 0, used, take, names));
        used += take;
      }
      if (used >= total) break;
      const next = step(cursor);
      if (!next) throw new Error(BOXES_FULL);
      cursor = next;
    }
  }
  return { chunks, newBags };
}

/** Best bag for a single card: the last-used bag if it has room, otherwise the best partial bag. */
export function suggestBagForSingle(bags: SlotBag[], lastBagId?: string): SlotBag | undefined {
  const last = bags.find((b) => b.id === lastBagId);
  if (last && last.status === 'open' && freeSpace(last) > 0) return last;
  const pref = byPreference(last);
  const partials = bags.filter((b) => b.status === 'open' && occupied(b) > 0 && freeSpace(b) > 0);
  if (partials.length) return [...partials].sort((a, b) => freeSpace(a) - freeSpace(b) || pref(a, b))[0];
  const empties = bags.filter((b) => b.status === 'open' && freeSpace(b) > 0).sort(pref);
  return empties[0];
}

export interface ConsolidationStep {
  sourceBagId: string;
  destBagId: string;
  /** Physical cards to move. */
  cardCount: number;
  /** Pulled cards whose return location moves along with the bag. */
  reservedCount: number;
  sourceBefore: number;
  destBefore: number;
  destAfter: number;
  destCapacity: number;
}

export interface ConsolidationPlan {
  steps: ConsolidationStep[];
  /** Low bags that could not be moved anywhere without overfilling. */
  stuck: string[];
}

/**
 * Plan merges that empty low bags with the fewest physical moves: each low bag moves whole into one
 * destination (one move per bag), destinations are never overfilled, and space reserved for pulled
 * cards is respected. Preference: same row, then same box, then best fit.
 */
export function planConsolidation(bags: SlotBag[], t: Thresholds): ConsolidationPlan {
  const state = new Map(bags.map((b) => [b.id, { ...b }]));
  const lowIds = new Set(bags.filter((b) => b.status !== 'reserved' && b.physical > 0 && isLow(b, t)).map((b) => b.id));
  const need = (b: SlotBag) => b.physical + b.reserved;
  const emptied = new Set<string>();
  const receivers = new Set<string>();
  const steps: ConsolidationStep[] = [];

  const choose = (source: SlotBag, candidates: SlotBag[]): SlotBag | undefined => {
    const n = need(source);
    const fits = candidates.filter((c) => c.id !== source.id && c.status === 'open' && !emptied.has(c.id) && freeSpace(c) >= n);
    fits.sort((a, b) => proximity(a, source) - proximity(b, source) || freeSpace(a) - freeSpace(b) || compareSlots(a, b));
    return fits[0];
  };

  const apply = (source: SlotBag, dest: SlotBag) => {
    const destBefore = occupied(dest);
    steps.push({
      sourceBagId: source.id,
      destBagId: dest.id,
      cardCount: source.physical,
      reservedCount: source.reserved,
      sourceBefore: occupied(source),
      destBefore,
      destAfter: destBefore + need(source),
      destCapacity: dest.capacity,
    });
    dest.physical += source.physical;
    dest.reserved += source.reserved;
    source.physical = 0;
    source.reserved = 0;
    emptied.add(source.id);
    receivers.add(dest.id);
  };

  const sources = [...lowIds].map((id) => state.get(id)!).sort((a, b) => need(a) - need(b) || compareSlots(a, b));
  const healthy = [...state.values()].filter((b) => !lowIds.has(b.id) && occupied(b) > 0);

  // Pass 1: move each low bag into a healthy bag with room.
  const leftovers: SlotBag[] = [];
  for (const source of sources) {
    const dest = choose(source, healthy);
    if (dest) apply(source, dest);
    else leftovers.push(source);
  }

  // Pass 2: merge the remaining low bags into each other (smallest into larger). A bag that has
  // received cards never moves again, so every card moves at most once.
  const stuck: string[] = [];
  for (const source of leftovers) {
    if (receivers.has(source.id) || emptied.has(source.id)) continue;
    const pool = leftovers.filter((b) => b.id !== source.id && !emptied.has(b.id));
    const dest = choose(source, pool);
    if (dest) apply(source, dest);
    else stuck.push(source.id);
  }
  return { steps, stuck: stuck.filter((id) => !receivers.has(id)) };
}

/** New positions (1..n, no gaps) for a row's bags, keeping their order. */
export function renumberRow(bags: { id: string; position: number }[]): { id: string; from: number; to: number }[] {
  return [...bags]
    .sort((a, b) => a.position - b.position)
    .map((b, i) => ({ id: b.id, from: b.position, to: i + 1 }))
    .filter((c) => c.from !== c.to);
}

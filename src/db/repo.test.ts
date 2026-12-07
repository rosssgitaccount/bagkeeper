import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { write, undoLast } from './write';
import {
  addToLocation,
  commitImport,
  createBag,
  createBox,
  createPullList,
  mergeKey,
  moveEntries,
  onBagsBecameLow,
  returnDeck,
  reverseBagOrder,
  moveStackNextTo,
  addWish,
  updateWish,
  removeWishes,
  fulfillWish,
  setStackOrder,
  backfillBagOrder,
  editEntry,
  editCopies,
  bagOrder,
  removeOneCopy,
  isEntryChecked,
  markEntriesChecked,
  setEntryQuantity,
  setPickPulled,
  undoImport,
  applyConsolidationStep,
  createDeck,
  deletePullList,
  pullIntoDeck,
  removeFromDeck,
  planMoves,
  confirmMoves,
  cancelMoves,
  moveBagOverflow,
  bagInboxCards,
  updateSettings,
  previewPullInto,
  planDeckCards,
  addBinderWishes,
} from './repo';
import { planCoverage, wantedCount } from '../decks/building';
import { exportBackup, importBackup, parseBackup, clearLocalDatabase, exportManaBoxCsv, exportMoxfieldCsv } from './backup';
import type { CachedCard, Entry } from './types';
import { autoFill } from '../import/allocator';
import { findTwin } from '../storage/grouping';
import { computeSlotBags, toSlotBoxes } from '../storage/slots';
import { parseManaBox } from '../import/csv';
import manaboxCsv from '../import/__fixtures__/manabox.csv?raw';

function card(id: string, name: string, extra: Partial<CachedCard> = {}): CachedCard {
  return { id, name, set: 'tst', set_name: 'Test', collector_number: id, rarity: 'common', colors: ['R'], color_identity: ['R'], cmc: 1, type_line: 'Instant', prices: { usd: '1.00' }, layout: 'normal', fetchedAt: Date.now(), ...extra };
}

async function reset() {
  await clearLocalDatabase();
}

async function entriesAt(locationType: string, locationId: string): Promise<Entry[]> {
  return db.entries.where('[locationType+locationId]').equals([locationType, locationId]).toArray();
}

beforeEach(reset);

describe('bags per row', () => {
  it("won't add a bag to a full row, and a box's own limit overrides the default", async () => {
    const box = await createBox({ type: 'monster3200', bagsPerRow: 2 });
    await createBag({ boxId: box.id, row: 1 });
    await createBag({ boxId: box.id, row: 1 });
    await expect(createBag({ boxId: box.id, row: 1 })).rejects.toThrow(/full/);
    // Other rows of the same box still have room.
    await expect(createBag({ boxId: box.id, row: 2 })).resolves.toMatchObject({ row: 2, position: 1 });
    // No limit of its own and the default is 0 (no limit): any number fits.
    const open = await createBox({ type: 'monster3200' });
    for (let i = 0; i < 3; i++) await createBag({ boxId: open.id, row: 1 });
    expect(await db.bags.where('boxId').equals(open.id).count()).toBe(3);
  });
});

describe('merge rule', () => {
  it('increments quantity for the same card + finish + condition + language in the same location', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      await addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 2, 'bag', bag.id);
      await addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', bag.id);
    });
    const rows = await entriesAt('bag', bag.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(5);
  });

  it('keeps separate rows when finish, condition, language or location differ', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const bag2 = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      const base = { scryfallId: 'bolt', finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en' };
      await addToLocation(w, base, 1, 'bag', bag.id);
      await addToLocation(w, { ...base, finish: 'foil' }, 1, 'bag', bag.id);
      await addToLocation(w, { ...base, condition: 'LP' }, 1, 'bag', bag.id);
      await addToLocation(w, { ...base, language: 'ja' }, 1, 'bag', bag.id);
      await addToLocation(w, base, 1, 'bag', bag2.id);
    });
    expect(await entriesAt('bag', bag.id)).toHaveLength(4);
    expect(await entriesAt('bag', bag2.id)).toHaveLength(1);
  });

  it('moving copies into a bag merges with the matching stack there', async () => {
    const box = await createBox({ type: 'monster3200' });
    const a = await createBag({ boxId: box.id, row: 1 });
    const b = await createBag({ boxId: box.id, row: 1 });
    const { entry } = await write(async (w) => {
      await addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 2, 'bag', b.id);
      return addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', a.id);
    });
    await moveEntries([{ entryId: entry.id, quantity: 1 }], 'bag', b.id);
    expect((await entriesAt('bag', a.id))[0].quantity).toBe(2);
    expect((await entriesAt('bag', b.id))[0].quantity).toBe(3);
    await moveEntries([{ entryId: entry.id }], 'bag', b.id);
    expect(await entriesAt('bag', a.id)).toHaveLength(0);
    expect((await entriesAt('bag', b.id))[0].quantity).toBe(5);
  });

  it('mergeKey includes origin only for pulled cards', () => {
    const base = { scryfallId: 'x', finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en' };
    expect(mergeKey({ ...base, locationType: 'bag', locationId: 'b', originLocationId: 'z' })).toBe(mergeKey({ ...base, locationType: 'bag', locationId: 'b' }));
    expect(mergeKey({ ...base, locationType: 'out', locationId: 'd', originLocationId: 'z' })).not.toBe(mergeKey({ ...base, locationType: 'out', locationId: 'd', originLocationId: 'y' }));
  });
});

describe('imports', () => {
  it('auto-fills from a ManaBox CSV, marks full bags, writes instructions and can be undone', async () => {
    const box = await createBox({ type: 'monster3200' });
    const parsed = parseManaBox(manaboxCsv);
    const cards = parsed.rows.map((r, i) => card(r.scryfallId ?? `x${i}`, r.name));
    await db.cardCache.bulkPut(cards);
    const names = parsed.rows.flatMap((r) => Array(r.quantity).fill(r.name));
    const plan = autoFill(names, { boxId: box.id, row: 1, position: 1 }, [], toSlotBoxes([box]), { defaultCapacity: 5, maxBagsPerRow: 0 });
    const batch = await commitImport({ rows: parsed.rows.map((row, i) => ({ row, card: cards[i] })), source: 'manabox', filename: 'manabox.csv', targetMode: 'autofill', plan });
    expect(batch.counts.cards).toBe(14);
    expect(batch.createdBagIds).toHaveLength(3);
    expect(batch.instructions?.[0]).toMatch(/^Cards 1–5 → B1-R1-01 \(new bag/);
    expect(batch.instructions?.[2]).toMatch(/^Cards 11–14 → B1-R1-03/);
    const bags = await db.bags.toArray();
    const statuses = bags.sort((a, b) => a.position - b.position).map((b) => b.status);
    expect(statuses).toEqual(['full', 'full', 'open']);
    const total = (await db.entries.toArray()).reduce((s, e) => s + e.quantity, 0);
    expect(total).toBe(14);

    await undoImport(batch.id);
    expect(await db.entries.count()).toBe(0);
    expect(await db.bags.count()).toBe(0);
    expect((await db.importBatches.get(batch.id))?.undone).toBe(true);
  });

  it('undo of an import into an existing stack only removes the imported copies', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await db.cardCache.put(card('bolt', 'Lightning Bolt'));
    await write((w) => addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 2, 'bag', bag.id));
    const slots = computeSlotBags(await db.bags.toArray(), [box], await db.entries.toArray(), 75);
    const plan = autoFill(['Lightning Bolt', 'Lightning Bolt'], { boxId: box.id, row: 1, position: 1 }, slots, [box], { defaultCapacity: 75, maxBagsPerRow: 0 });
    const batch = await commitImport({
      rows: [{ row: { line: 1, name: 'Lightning Bolt', quantity: 2, finish: 'nonfoil', condition: 'NM', language: 'en' }, card: card('bolt', 'Lightning Bolt') }],
      source: 'text',
      targetMode: 'autofill',
      plan,
    });
    expect((await entriesAt('bag', bag.id))[0].quantity).toBe(4);
    await undoImport(batch.id);
    expect((await entriesAt('bag', bag.id))[0].quantity).toBe(2);
    expect(await db.bags.count()).toBe(1);
  });
});

describe('pull list round-trip', () => {
  it('pulls checked picks to Out: deck, keeps reserved space, and returns everything to the original bags', async () => {
    const box = await createBox({ type: 'monster3200' });
    const b1 = await createBag({ boxId: box.id, row: 1 });
    const b2 = await createBag({ boxId: box.id, row: 2 });
    await db.cardCache.bulkPut([card('bolt', 'Lightning Bolt'), card('sol', 'Sol Ring', { colors: [] })]);
    await write(async (w) => {
      await addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', b1.id);
      await addToLocation(w, { scryfallId: 'bolt', finish: 'foil', condition: 'NM', language: 'en' }, 1, 'bag', b2.id);
      await addToLocation(w, { scryfallId: 'sol', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', b2.id);
    });
    const before = (await db.entries.toArray()).map((e) => `${e.scryfallId}|${e.finish}|${e.locationId}|${e.quantity}`).sort();
    const list = await createPullList({ name: 'Burn', decklist: '4 Lightning Bolt\n1 Sol Ring\n1 Black Lotus', exactPrinting: false, ignoreBasics: false });
    expect(list.missing).toEqual([{ quantity: 1, name: 'Black Lotus' }]);
    expect(list.picks.reduce((s, p) => s + p.quantity, 0)).toBe(5);

    await setPickPulled(list.id, list.picks.map((p) => p.id), true);
    const out = await entriesAt('out', list.id);
    expect(out.reduce((s, e) => s + e.quantity, 0)).toBe(5);
    expect(await entriesAt('bag', b1.id)).toHaveLength(0);
    // reserved space still counts toward the original bags
    const slots = computeSlotBags(await db.bags.toArray(), [box], await db.entries.toArray(), 75);
    expect(slots.find((s) => s.id === b1.id)).toMatchObject({ physical: 0, reserved: 3 });

    // undo the pull
    await undoLast();
    expect((await entriesAt('bag', b1.id))[0].quantity).toBe(3);
    await setPickPulled(list.id, list.picks.map((p) => p.id), true);

    const returned = await returnDeck(list.id, 'original');
    expect(returned).toBe(5);
    expect(await entriesAt('out', list.id)).toHaveLength(0);
    const after = (await db.entries.toArray()).map((e) => `${e.scryfallId}|${e.finish}|${e.locationId}|${e.quantity}`).sort();
    expect(after).toEqual(before);
    expect((await db.pullLists.get(list.id))?.status).toBe('returned');
  });

  it('return to Inbox sends everything to the inbox', async () => {
    const box = await createBox({ type: 'monster3200' });
    const b1 = await createBag({ boxId: box.id, row: 1 });
    await db.cardCache.put(card('bolt', 'Lightning Bolt'));
    await write((w) => addToLocation(w, { scryfallId: 'bolt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 2, 'bag', b1.id));
    const list = await createPullList({ name: 'D', decklist: '2 Lightning Bolt', exactPrinting: false, ignoreBasics: false });
    await setPickPulled(list.id, list.picks.map((p) => p.id), true);
    await returnDeck(list.id, 'inbox');
    expect((await entriesAt('inbox', 'inbox'))[0].quantity).toBe(2);
  });
});

describe('low bag flags and consolidation', () => {
  it('notifies when an action drops a bag below the low threshold, and consolidation merges it', async () => {
    const box = await createBox({ type: 'monster3200' });
    const low = await createBag({ boxId: box.id, row: 1, capacity: 10 });
    const dest = await createBag({ boxId: box.id, row: 1, capacity: 10 });
    const { entry } = await write(async (w) => {
      await addToLocation(w, { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' }, 5, 'bag', dest.id);
      return addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 4, 'bag', low.id);
    });
    const flagged: string[] = [];
    const off = onBagsBecameLow((bags) => flagged.push(...bags.map((b) => b.id)));
    await setEntryQuantity(entry.id, 2);
    off();
    expect(flagged).toEqual([low.id]);
    await applyConsolidationStep(low.id, dest.id);
    expect(await entriesAt('bag', low.id)).toHaveLength(0);
    expect((await entriesAt('bag', dest.id)).reduce((s, e) => s + e.quantity, 0)).toBe(7);
    await undoLast();
    expect((await entriesAt('bag', low.id))[0].quantity).toBe(2);
  });
});

describe('backup', () => {
  it('export → import round-trip produces an identical database', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 2, nickname: 'Reds' });
    await db.cardCache.bulkPut([card('bolt', 'Lightning Bolt'), card('sol', 'Sol Ring')]);
    await write(async (w) => {
      await addToLocation(w, { scryfallId: 'bolt', finish: 'foil', condition: 'LP', language: 'ja', tags: ['trade'] }, 3, 'bag', bag.id);
      await addToLocation(w, { scryfallId: 'sol', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'inbox', 'inbox');
    }, { label: 'seed' });
    await createPullList({ name: 'Deck', decklist: '1 Sol Ring', exactPrinting: false, ignoreBasics: false });

    const first = await exportBackup();
    const json = JSON.stringify(first);
    await clearLocalDatabase();
    expect(await db.entries.count()).toBe(0);
    await importBackup(parseBackup(json), 'replace');
    const second = await exportBackup();
    expect({ ...second, exportedAt: '' }).toEqual({ ...first, exportedAt: '' });
  });

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('{"hello":1}')).toThrow(/not a Bagkeeper backup/);
    expect(() => parseBackup('nope')).toThrow(/not valid JSON/);
    expect(() => parseBackup('{"app":"bagkeeper","schemaVersion":1,"tables":{"entries":[{"id":"a","updatedAt":1},{"quantity":2}]}}')).toThrow(/damaged row \(number 2\)/);
  });

  it('merge keeps local rows and renumbers clashing boxes', async () => {
    await createBox({ type: 'monster3200' });
    const backup = await exportBackup();
    await clearLocalDatabase();
    await createBox({ type: 'shoebox1600' });
    await importBackup(backup, 'merge');
    const numbers = (await db.boxes.toArray()).map((b) => b.number).sort();
    expect(numbers).toEqual([1, 2]);
  });

  it('exports Moxfield and ManaBox CSVs', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await db.cardCache.put(card('bolt', 'Lightning Bolt'));
    await write((w) => addToLocation(w, { scryfallId: 'bolt', finish: 'foil', condition: 'LP', language: 'en' }, 2, 'bag', bag.id));
    const mox = await exportMoxfieldCsv();
    expect(mox.split('\n')[0]).toContain('"Count","Tradelist Count","Name","Edition"');
    expect(mox).toContain('"Lightly Played"');
    const mb = await exportManaBoxCsv();
    expect(mb.split('\n')[0]).toContain('Name,Set code,Set name,Collector number,Foil');
    expect(mb).toContain('B1-R1-01');
    // exported ManaBox CSV parses back with our own parser
    expect(parseManaBox(mb).rows[0]).toMatchObject({ name: 'Lightning Bolt', quantity: 2, finish: 'foil', condition: 'LP' });
  });
});

describe('bag order', () => {
  const row = (line: number, name: string) => ({ line, name, quantity: 1, finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en' });
  const order = async (bagId: string) => {
    const list = await entriesAt('bag', bagId);
    const cards = new Map((await db.cardCache.toArray()).map((c) => [c.id, c.name]));
    return list.sort((a, b) => (a.bagSeq ?? 0) - (b.bagSeq ?? 0)).map((e) => cards.get(e.scryfallId));
  };

  it('keeps stack order on import, puts later cards at the back, and keeps order through moves and merges', async () => {
    const box = await createBox({ type: 'monster3200' });
    const cs = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map((n) => card(n.toLowerCase(), n));
    await db.cardCache.bulkPut(cs);
    const plan = autoFill(['Charlie', 'Alpha', 'Bravo'], { boxId: box.id, row: 1, position: 1 }, [], toSlotBoxes([box]), { defaultCapacity: 50, maxBagsPerRow: 0 });
    await commitImport({ rows: [row(1, 'Charlie'), row(2, 'Alpha'), row(3, 'Bravo')].map((r, i) => ({ row: r, card: [cs[2], cs[0], cs[1]][i] })), source: 'text', targetMode: 'autofill', plan });
    const bagId = (await db.bags.toArray())[0].id;
    expect(await order(bagId)).toEqual(['Charlie', 'Alpha', 'Bravo']);

    // a top-off goes to the back
    const slots = computeSlotBags(await db.bags.toArray(), [box], await db.entries.toArray(), 50);
    const plan2 = autoFill(['Delta'], { boxId: box.id, row: 1, position: 1 }, slots, [box], { defaultCapacity: 50, maxBagsPerRow: 0 });
    await commitImport({ rows: [{ row: row(1, 'Delta'), card: cs[3] }], source: 'text', targetMode: 'autofill', plan: plan2 });
    expect(await order(bagId)).toEqual(['Charlie', 'Alpha', 'Bravo', 'Delta']);

    // moving several stacks into another bag keeps their relative order, after what is already there
    const other = await createBag({ boxId: box.id, row: 2 });
    await write((w) => addToLocation(w, { scryfallId: 'echo', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', other.id));
    const ids = await entriesAt('bag', bagId);
    const byName = new Map(ids.map((e) => [e.scryfallId, e.id]));
    await moveEntries([{ entryId: byName.get('delta')! }, { entryId: byName.get('charlie')! }], 'bag', other.id);
    expect(await order(other.id)).toEqual(['Echo', 'Charlie', 'Delta']);
    expect(await order(bagId)).toEqual(['Alpha', 'Bravo']);
  });
});

describe('reverse bag order', () => {
  it('flips front and back and can be undone', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const ids: string[] = [];
    for (const id of ['a', 'b', 'c']) {
      const r = await write((w) => addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
      ids.push(r.entry.id);
    }
    const front = async () => (await entriesAt('bag', bag.id)).sort((x, y) => (x.bagSeq ?? 0) - (y.bagSeq ?? 0)).map((e) => e.scryfallId);
    expect(await front()).toEqual(['a', 'b', 'c']);
    await reverseBagOrder(bag.id, ids);
    expect(await front()).toEqual(['c', 'b', 'a']);
    await undoLast();
    expect(await front()).toEqual(['a', 'b', 'c']);
  });

  it('puts stacks in a dragged order, keeps new cards at the back, and can be undone', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const ids: string[] = [];
    for (const id of ['a', 'b', 'c']) {
      const r = await write((w) => addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
      ids.push(r.entry.id);
    }
    const front = async () => (await entriesAt('bag', bag.id)).sort((x, y) => (x.bagSeq ?? 0) - (y.bagSeq ?? 0)).map((e) => e.scryfallId);
    await setStackOrder('bag', bag.id, [ids[2], ids[0], ids[1]]);
    expect(await front()).toEqual(['c', 'a', 'b']);
    await write((w) => addToLocation(w, { scryfallId: 'd', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    expect(await front()).toEqual(['c', 'a', 'b', 'd']);
    // Undo puts the dragged stacks back; the card added afterwards stays at the back.
    await undoLast();
    expect(await front()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('bag order backfill', () => {
  it('rebuilds the order of older stacks from their import record, ahead of newer stacks', async () => {
    const box = await createBox({ type: 'monster3200' });
    const names = ['Dragonclaw Strike', 'Opt', 'Abrade', 'Street Wraith'];
    const cs = names.map((n, i) => card(`c${i}`, n));
    await db.cardCache.bulkPut(cs);
    const plan = autoFill(names, { boxId: box.id, row: 1, position: 1 }, [], toSlotBoxes([box]), { defaultCapacity: 50, maxBagsPerRow: 0 });
    await commitImport({ rows: names.map((n, i) => ({ row: { line: i + 1, name: n, quantity: 1, finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en' }, card: cs[i] })), source: 'manabox', targetMode: 'autofill', plan });
    const bagId = (await db.bags.toArray())[0].id;
    // simulate data saved before bag order existed
    for (const e of await entriesAt('bag', bagId)) await db.entries.put({ ...e, bagSeq: undefined });
    // a card added afterwards keeps its place at the back
    await db.cardCache.put(card('late', 'Zzz Late'));
    await write((w) => addToLocation(w, { scryfallId: 'late', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bagId));

    expect(await backfillBagOrder()).toBe(4);
    const byName = new Map((await db.cardCache.toArray()).map((c) => [c.id, c.name]));
    const order = (await entriesAt('bag', bagId)).sort((a, b) => (a.bagSeq ?? 0) - (b.bagSeq ?? 0)).map((e) => byName.get(e.scryfallId));
    expect(order).toEqual(['Dragonclaw Strike', 'Opt', 'Abrade', 'Street Wraith', 'Zzz Late']);
    expect(await backfillBagOrder()).toBe(0);
    expect(await db.history.count()).toBeLessThanOrEqual(2);
  });
});

describe('editing a stack in a bag', () => {
  it('changes version, finish, condition and quantity, keeps its place when it matches another stack, and removes at 0', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const add = (id: string, finish: 'nonfoil' | 'foil') =>
      write((w) => addToLocation(w, { scryfallId: id, finish, condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    const a = await add('m19-shock', 'nonfoil');
    await add('m20-shock', 'foil');
    await editEntry(a.entry.id, { condition: 'LP', quantity: 2 });
    expect((await db.entries.get(a.entry.id))).toMatchObject({ condition: 'LP', quantity: 2 });
    // Becomes identical to the other stack: it stays where it is (the card hasn't moved yet)…
    await editEntry(a.entry.id, { scryfallId: 'm20-shock', finish: 'foil', condition: 'NM' });
    expect(await entriesAt('bag', bag.id)).toHaveLength(2);
    // …until you move it there, which joins the two.
    const other = (await entriesAt('bag', bag.id)).find((e) => e.id !== a.entry.id)!;
    await moveStackNextTo(a.entry.id, other.id);
    const here = await entriesAt('bag', bag.id);
    expect(here).toHaveLength(1);
    expect(here[0]).toMatchObject({ scryfallId: 'm20-shock', finish: 'foil', quantity: 3 });
    await editEntry(here[0].id, { quantity: 0 });
    expect(await entriesAt('bag', bag.id)).toHaveLength(0);
    await undoLast();
    expect((await entriesAt('bag', bag.id))[0].quantity).toBe(3);
  });
});

describe('editing some copies of a stack', () => {
  it('splits one copy off right behind its stack, or changes all of them', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const add = (id: string, qty: number) => write((w) => addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, qty, 'bag', bag.id));
    const hawk = await add('hawk', 4);
    await add('opt', 1);
    await editCopies(hawk.entry.id, 1, { finish: 'foil' });
    const order = (await entriesAt('bag', bag.id)).sort((a, b) => (a.bagSeq ?? 0) - (b.bagSeq ?? 0)).map((e) => `${e.scryfallId}:${e.finish}x${e.quantity}`);
    expect(order).toEqual(['hawk:nonfoilx3', 'hawk:foilx1', 'opt:nonfoilx1']);
    await editCopies(hawk.entry.id, 3, { condition: 'LP' });
    expect((await db.entries.get(hawk.entry.id))?.condition).toBe('LP');
    await undoLast();
    expect((await db.entries.get(hawk.entry.id))?.condition).toBe('NM');
  });

  it('keeps the changed copy at its own spot in the bag', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const add = (id: string, qty: number) => write((w) => addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, qty, 'bag', bag.id));
    await add('opt', 1);
    const hawk = await add('hawk', 4);
    await add('bolt', 1);
    const order = async () => (await entriesAt('bag', bag.id)).sort(bagOrder).map((e) => `${e.scryfallId}:${e.language}x${e.quantity}`);
    // The front copy changes: it stays in front of the other three.
    await editCopies(hawk.entry.id, 1, { language: 'ja' }, 1);
    expect(await order()).toEqual(['opt:enx1', 'hawk:jax1', 'hawk:enx3', 'bolt:enx1']);
    await undoLast();
    // A middle copy (copy 2 of 4) splits the stack around it.
    const ids = await editCopies(hawk.entry.id, 1, { language: 'ja' }, 2);
    expect(await order()).toEqual(['opt:enx1', 'hawk:enx1', 'hawk:jax1', 'hawk:enx2', 'bolt:enx1']);
    expect(ids).toHaveLength(2);
    await undoLast();
    expect(await order()).toEqual(['opt:enx1', 'hawk:enx4', 'bolt:enx1']);
  });
});

describe('removing one copy', () => {
  it('takes one card off a stack, removes a single card, and can be undone', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const two = await write((w) => addToLocation(w, { scryfallId: 'dup', finish: 'nonfoil', condition: 'NM', language: 'en' }, 2, 'bag', bag.id));
    const one = await write((w) => addToLocation(w, { scryfallId: 'solo', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    await removeOneCopy([two.entry.id, one.entry.id]);
    expect((await db.entries.get(two.entry.id))?.quantity).toBe(1);
    expect(await db.entries.get(one.entry.id)).toBeUndefined();
    await undoLast();
    expect((await db.entries.get(two.entry.id))?.quantity).toBe(2);
    expect((await db.entries.get(one.entry.id))?.quantity).toBe(1);
  });
});

describe('checked cards', () => {
  it('tracks which stacks were checked, and a new copy makes its stack unchecked again', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const add = () => write((w) => addToLocation(w, { scryfallId: 'opt', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    const a = await add();
    expect(isEntryChecked(a.entry)).toBe(false);
    await markEntriesChecked([a.entry.id]);
    expect(isEntryChecked((await db.entries.get(a.entry.id))!)).toBe(true);
    await add(); // a second copy joins the stack
    expect(isEntryChecked((await db.entries.get(a.entry.id))!)).toBe(false);
  });

  it('treats older stacks as checked when they were in the bag at its last full check', () => {
    expect(isEntryChecked({ addedAt: 100 }, 200)).toBe(true);
    expect(isEntryChecked({ addedAt: 300 }, 200)).toBe(false);
    expect(isEntryChecked({ addedAt: 100, checkedAt: 0 }, 200)).toBe(false);
    expect(isEntryChecked({ addedAt: 100 })).toBe(false);
  });
});

describe('my decks', () => {
  it('records an existing deck, takes cards from a bag into it, and puts them back where they came from', async () => {
    await db.cardCache.bulkPut([card('a', 'Sol Ring'), card('b', 'Swords to Plowshares')]);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', bag.id));

    const deck = await createDeck({ name: 'Edgar', format: 'Commander', decklist: '1 Sol Ring', cards: [{ quantity: 1, fields: { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' } }], missing: [{ quantity: 1, name: 'Nonsense' }] });
    expect(deck).toMatchObject({ kind: 'deck', format: 'Commander', missing: [{ name: 'Nonsense' }] });
    expect((await entriesAt('out', deck.id)).map((e) => [e.scryfallId, e.quantity, e.originLocationId])).toEqual([['a', 1, undefined]]);

    const [stack] = await entriesAt('bag', bag.id);
    await pullIntoDeck(deck.id, stack.id, 1);
    expect((await entriesAt('bag', bag.id))[0].quantity).toBe(2);
    const fromBag = (await entriesAt('out', deck.id)).find((e) => e.scryfallId === 'b')!;
    expect(fromBag.originLocationId).toBe(bag.id);

    await removeFromDeck(fromBag.id, 1, 'original');
    expect((await entriesAt('bag', bag.id))[0].quantity).toBe(3);
    const sol = (await entriesAt('out', deck.id))[0];
    await removeFromDeck(sol.id, 1, 'original');
    expect((await entriesAt('inbox', 'inbox')).map((e) => e.scryfallId)).toEqual(['a']);
  });

  it('removing as sold takes the copies out of the collection', async () => {
    await db.cardCache.put(card('a', 'Sol Ring'));
    const deck = await createDeck({ name: 'X', decklist: '', cards: [{ quantity: 2, fields: { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' } }] });
    const [e] = await entriesAt('out', deck.id);
    await removeFromDeck(e.id, 1, 'delete');
    expect((await entriesAt('out', deck.id))[0].quantity).toBe(1);
  });

  it('binder cards get pocket order as they go in', async () => {
    await db.cardCache.bulkPut([card('a', 'A'), card('b', 'B')]);
    await write(async (w) => {
      await addToLocation(w, { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'binder', 'binder');
      await addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'binder', 'binder');
    });
    const seqs = (await entriesAt('binder', 'binder')).sort(bagOrder).map((e) => e.scryfallId);
    expect(seqs).toEqual(['b', 'a']);
  });
});

describe('move tasks', () => {
  it('keeps a planned move as a task until it is confirmed, then moves the cards', async () => {
    await db.cardCache.put(card('a', 'Sol Ring'));
    const box = await createBox({ type: 'monster3200' });
    const from = await createBag({ boxId: box.id, row: 1 });
    const to = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', from.id));
    const [stack] = await entriesAt('bag', from.id);

    await planMoves([{ entryId: stack.id, quantity: 2 }], 'bag', to.id);
    expect((await entriesAt('bag', from.id))[0]).toMatchObject({ quantity: 3, pendingMove: { destType: 'bag', destId: to.id, quantity: 2 } });
    expect(await entriesAt('bag', to.id)).toHaveLength(0);

    expect(await confirmMoves([stack.id])).toBe(2);
    expect((await entriesAt('bag', from.id))[0]).toMatchObject({ quantity: 1, pendingMove: undefined });
    const moved = (await entriesAt('bag', to.id))[0];
    expect(moved.quantity).toBe(2);
    expect(moved.pendingMove).toBeUndefined();
  });

  it('cancelling a task leaves the card where it is; moving into a deck remembers the bag', async () => {
    await db.cardCache.put(card('a', 'Sol Ring'));
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    const [stack] = await entriesAt('bag', bag.id);
    const deck = await createDeck({ name: 'D', decklist: '', cards: [] });
    await planMoves([{ entryId: stack.id }], 'out', deck.id);
    await cancelMoves([stack.id]);
    expect((await entriesAt('bag', bag.id))[0].pendingMove).toBeUndefined();
    await moveEntries([{ entryId: stack.id }], 'out', deck.id);
    expect((await entriesAt('out', deck.id))[0]).toMatchObject({ originLocationType: 'bag', originLocationId: bag.id });
  });

  it('pulling a list into a deck: tasks show as planned cards, and ticking them off moves the cards in', async () => {
    await db.cardCache.bulkPut([card('a', 'Sol Ring'), card('b', 'Opt')]);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', bag.id));
    const deck = await createDeck({ name: 'D', decklist: '', cards: [], building: true });
    const p = await previewPullInto('2 Sol Ring\n1 Opt', { type: 'out', id: deck.id }, { exactPrinting: false, ignoreBasics: false, sources: ['bag', 'inbox', 'binder'] });
    expect(p.picks.map((x) => [x.name, x.quantity])).toEqual([['Sol Ring', 2]]);
    expect(p.missing).toEqual([{ quantity: 1, name: 'Opt' }]);
    expect(p.toWish).toEqual([{ quantity: 1, name: 'Opt' }]);
    await planDeckCards(deck.id, p.picks.map((x) => ({ quantity: x.quantity, fields: { scryfallId: x.scryfallId, finish: x.finish, condition: x.condition, language: x.language } })));
    await planMoves([{ entryId: p.picks[0].sourceEntryId, quantity: 2 }], 'out', deck.id);
    expect((await entriesAt('wish', deck.id)).reduce((t, e) => t + e.quantity, 0)).toBe(2);
    // Already waiting in Tasks: a second preview doesn't take the same copies again.
    const again = await previewPullInto('2 Sol Ring', { type: 'out', id: deck.id }, { exactPrinting: false, ignoreBasics: false, sources: ['bag'] });
    expect(again.picks).toEqual([]);
    await confirmMoves([p.picks[0].sourceEntryId]);
    expect((await entriesAt('out', deck.id)).reduce((t, e) => t + e.quantity, 0)).toBe(2);
    expect(await entriesAt('wish', deck.id)).toEqual([]);
    expect((await entriesAt('bag', bag.id))[0].quantity).toBe(1);
    // Now in the deck: pulling the same list again finds them there.
    const done = await previewPullInto('2 Sol Ring', { type: 'out', id: deck.id }, { exactPrinting: false, ignoreBasics: false, sources: ['bag'] });
    expect(done.already).toEqual([{ name: 'Sol Ring', quantity: 2 }]);
    expect(done.picks).toEqual([]);
  });

  it('pulling a list into a binder counts the cards already in it and leaves other binders alone when asked', async () => {
    await db.cardCache.bulkPut([card('a', 'Sol Ring'), card('b', 'Opt')]);
    await write((w) => addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'binder', 'binder'));
    await write((w) => addToLocation(w, { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'binder', 'other'));
    const p = await previewPullInto('1 Sol Ring\n1 Opt',{ type: 'binder', id: 'binder' }, { exactPrinting: false, ignoreBasics: false, sources: ['bag', 'inbox'] });
    expect(p.already).toEqual([{ name: 'Sol Ring', quantity: 1 }]);
    expect(p.picks).toEqual([]);
    expect(p.missing).toEqual([{ quantity: 1, name: 'Opt' }]);
    await addBinderWishes('binder', [{ quantity: 1, fields: { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' } }]);
    const again = await previewPullInto('1 Opt', { type: 'binder', id: 'binder' }, { exactPrinting: false, ignoreBasics: false, sources: ['bag', 'inbox'] });
    expect(again.toWish).toEqual([]);
  });

  it('deleting a deck also drops the tasks to move cards into it', async () => {
    await db.cardCache.put(card('a', 'Sol Ring'));
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    const [stack] = await entriesAt('bag', bag.id);
    const deck = await createDeck({ name: 'D', decklist: '', cards: [], building: true });
    await planMoves([{ entryId: stack.id }], 'out', deck.id);
    await deletePullList(deck.id);
    expect((await entriesAt('bag', bag.id))[0].pendingMove).toBeUndefined();
  });
});

describe('binder pockets', () => {
  it('a card taken out leaves a hole that the next card fills; nothing else moves', async () => {
    await db.cardCache.bulkPut([card('a', 'Alpha', { colors: ['R'] }), card('b', 'Bravo', { colors: ['R'] }), card('c', 'Charlie', { colors: ['R'] }), card('d', 'Delta', { colors: ['R'] })]);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      for (const id of ['a', 'b', 'c', 'd']) await addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id);
    });
    const inBag = await entriesAt('bag', bag.id);
    const byCard = (id: string) => inBag.find((e) => e.scryfallId === id)!.id;
    await moveEntries(['a', 'b', 'c'].map((id) => ({ entryId: byCard(id) })), 'binder', 'binder');
    const pockets = async () => Object.fromEntries((await entriesAt('binder', 'binder')).map((e) => [e.scryfallId, e.binderSlots]));
    expect(await pockets()).toEqual({ a: [0], b: [1], c: [2] });

    const bravo = (await entriesAt('binder', 'binder')).find((e) => e.scryfallId === 'b')!;
    await moveEntries([{ entryId: bravo.id }], 'bag', bag.id);
    expect(await pockets()).toEqual({ a: [0], c: [2] });
    expect((await entriesAt('bag', bag.id)).find((e) => e.scryfallId === 'b')!.binderSlots).toBeUndefined();

    await moveEntries([{ entryId: byCard('d') }], 'binder', 'binder');
    expect(await pockets()).toEqual({ a: [0], c: [2], d: [1] });
  });
});

describe('too-full bags', () => {
  it('moves the back cards into the next bag, keeps the bag full, and a bag marked full by hand stays full', async () => {
    await db.cardCache.bulkPut([card('a', 'Alpha'), card('b', 'Bravo')]);
    const box = await createBox({ type: 'monster3200' });
    const full = await createBag({ boxId: box.id, row: 1 });
    const next = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      await addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'bag', full.id);
      await addToLocation(w, { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' }, 4, 'bag', full.id);
    });
    const steps = await moveBagOverflow(full.id, 5, 'next', { keepFull: true, setCapacity: true });
    expect(steps).toEqual([{ destType: 'bag', destId: next.id, fromPos: 6, toPos: 7 }]);
    expect((await entriesAt('bag', full.id)).reduce((s, e) => s + e.quantity, 0)).toBe(5);
    expect((await entriesAt('bag', next.id)).map((e) => [e.scryfallId, e.quantity])).toEqual([['b', 2]]);
    expect(await db.bags.get(full.id)).toMatchObject({ status: 'full', keepFull: true, capacity: 5 });

    // Taking a card out doesn't reopen a bag marked full by hand.
    const [alpha] = (await entriesAt('bag', full.id)).filter((e) => e.scryfallId === 'a');
    await moveEntries([{ entryId: alpha.id, quantity: 1 }], 'inbox', 'inbox');
    expect((await db.bags.get(full.id))!.status).toBe('full');
  });
});

describe('bagging the Inbox', () => {
  it('auto-fills the open bags, opens a new bag when they run out, and can be undone', async () => {
    await db.cardCache.bulkPut([card('a', 'Alpha'), card('b', 'Bravo')]);
    const box = await createBox({ type: 'monster3200' });
    await updateSettings({ defaultCapacity: 3 });
    const first = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      await addToLocation(w, { scryfallId: 'a', finish: 'nonfoil', condition: 'NM', language: 'en' }, 2, 'inbox', 'inbox');
      await addToLocation(w, { scryfallId: 'b', finish: 'nonfoil', condition: 'NM', language: 'en' }, 3, 'inbox', 'inbox');
    });
    const inbox = (await entriesAt('inbox', 'inbox')).sort((x, y) => x.scryfallId.localeCompare(y.scryfallId));
    const slots = computeSlotBags(await db.bags.toArray(), await db.boxes.toArray(), await db.entries.toArray(), 3);
    const plan = autoFill(['A', 'A', 'B', 'B', 'B'], { boxId: box.id, row: 1, position: 1 }, slots, toSlotBoxes(await db.boxes.toArray()), { defaultCapacity: 3, maxBagsPerRow: 0 });
    expect(plan.newBags).toHaveLength(1);
    const steps = await bagInboxCards(inbox.map((e) => ({ entryId: e.id, quantity: e.quantity })), plan);
    expect(steps).toHaveLength(2);
    expect(await entriesAt('inbox', 'inbox')).toHaveLength(0);
    expect((await entriesAt('bag', first.id)).reduce((s, e) => s + e.quantity, 0)).toBe(3);
    const bags = await db.bags.toArray();
    expect(bags).toHaveLength(2);
    const second = bags.find((b) => b.id !== first.id)!;
    expect((await entriesAt('bag', second.id)).reduce((s, e) => s + e.quantity, 0)).toBe(2);

    await undoLast();
    expect((await entriesAt('inbox', 'inbox')).reduce((s, e) => s + e.quantity, 0)).toBe(5);
    expect(await db.bags.count()).toBe(1);
  });
});

describe('Inbox order', () => {
  it('keeps cards in the order they went in, not A–Z', async () => {
    await db.cardCache.bulkPut([card('z', 'Zebra'), card('a', 'Aardvark'), card('m', 'Mole')]);
    await write(async (w) => {
      for (const id of ['z', 'a', 'm']) await addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'inbox', 'inbox');
    });
    expect((await entriesAt('inbox', 'inbox')).sort(bagOrder).map((e) => e.scryfallId)).toEqual(['z', 'a', 'm']);
  });
});

describe('wishlist', () => {
  it('plans a wanted card in a binder pocket, and the card takes that pocket when it arrives', async () => {
    await db.cardCache.bulkPut([card('a', 'Alpha', { colors: ['R'] }), card('b', 'Bravo', { colors: ['R'] }), card('w', 'Wanted', { colors: ['R'] })]);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      for (const id of ['a', 'b', 'w']) await addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id);
    });
    const inBag = await entriesAt('bag', bag.id);
    const byCard = (id: string) => inBag.find((e) => e.scryfallId === id)!.id;
    // Plan "Wanted" in the first pocket before having it in the binder.
    const wish = await addWish({ scryfallId: 'w', binderId: 'binder', slot: 0 });
    expect(wish.locationType).toBe('wish');
    await moveEntries([{ entryId: byCard('a') }, { entryId: byCard('b') }], 'binder', 'binder');
    const pockets = async () => Object.fromEntries((await entriesAt('binder', 'binder')).map((e) => [e.scryfallId, e.binderSlots]));
    // The planned pocket stays reserved for it.
    expect(await pockets()).toEqual({ a: [1], b: [2] });
    // The real card arrives: it takes the planned pocket and the wish is done.
    await moveEntries([{ entryId: byCard('w') }], 'binder', 'binder');
    expect(await pockets()).toEqual({ a: [1], b: [2], w: [0] });
    expect(await entriesAt('wish', 'binder')).toHaveLength(0);
  });

  it('"Got it" turns a wish into a card you own; wishes never count as owned for pull lists', async () => {
    await db.cardCache.bulkPut([card('w', 'Wanted'), card('p', 'Planned')]);
    const loose = await addWish({ scryfallId: 'w', quantity: 2 });
    const planned = await addWish({ scryfallId: 'p', binderId: 'binder', slot: 4 });
    const list = await createPullList({ name: 'Test', decklist: '1 Wanted', exactPrinting: false, ignoreBasics: true });
    expect(list.picks).toHaveLength(0);
    expect(await fulfillWish(loose.id)).toBe('inbox');
    expect((await entriesAt('inbox', 'inbox')).find((e) => e.scryfallId === 'w')).toMatchObject({ quantity: 2 });
    expect(await fulfillWish(planned.id)).toBe('binder');
    expect((await entriesAt('binder', 'binder')).find((e) => e.scryfallId === 'p')!.binderSlots).toEqual([4]);
    await undoLast();
    expect(await entriesAt('wish', 'binder')).toHaveLength(1);
  });
});

describe('cards joining their twins on import', () => {
  it('adds the twin card to the bag that already holds it (same stack), the rest to the planned bags', async () => {
    const cs = [card('sol', 'Sol Ring'), card('opt', 'Opt'), card('bolt', 'Lightning Bolt')];
    await db.cardCache.bulkPut(cs);
    const box = await createBox({ type: 'monster3200' });
    const home = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'sol', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', home.id));
    const row = (name: string, i: number) => ({ line: i + 1, name, quantity: 1, finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en' });
    const plan = autoFill(['Opt', 'Lightning Bolt'], { boxId: box.id, row: 2, position: 1 }, [], toSlotBoxes([box]), { defaultCapacity: 50, maxBagsPerRow: 0 });
    await commitImport({
      rows: [{ row: row('Opt', 0), card: cs[1] }, { row: row('Lightning Bolt', 2), card: cs[2] }],
      twinRows: [{ row: row('Sol Ring', 1), card: cs[0], bagId: home.id }],
      twinInstruction: 'Pull 1 card…',
      source: 'manabox',
      targetMode: 'autofill',
      plan,
    });
    const inHome = await entriesAt('bag', home.id);
    expect(inHome).toHaveLength(1);
    expect(inHome[0]).toMatchObject({ scryfallId: 'sol', quantity: 2 });
    const batch = (await db.importBatches.toArray())[0];
    expect(batch.instructions?.[0]).toBe('Pull 1 card…');
    // Undoing the import takes the twin copy back out too.
    await undoImport(batch.id);
    expect((await entriesAt('bag', home.id))[0]).toMatchObject({ quantity: 1 });
  });
});

describe('keeping the same card together in a bag', () => {
  it('finds a same-name card elsewhere in the bag and moves a stack right behind it', async () => {
    await db.cardCache.bulkPut([card('sol1', 'Sol Ring', { oracle_id: 'o-sol' }), card('sol2', 'Sol Ring', { oracle_id: 'o-sol' }), card('opt', 'Opt'), card('bolt', 'Lightning Bolt')]);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    const ids: string[] = [];
    for (const id of ['sol1', 'opt', 'bolt', 'sol2']) {
      const r = await write((w) => addToLocation(w, { scryfallId: id, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
      ids.push(r.entry.id);
    }
    const ordered = async () => {
      const es = (await entriesAt('bag', bag.id)).sort(bagOrder);
      const cs = await db.cardCache.bulkGet(es.map((e) => e.scryfallId));
      return es.map((entry, i) => ({ entry, card: cs[i], name: cs[i]!.name, nameNorm: '', groupKey: '', locationLabel: '', locSort: 0 }));
    };
    // The first Sol Ring's twin (another printing) is further back.
    expect(findTwin(await ordered(), ids[0])).toMatchObject({ direction: 'later', twin: { entry: { id: ids[3] } } });
    expect(findTwin(await ordered(), ids[3])).toMatchObject({ direction: 'earlier' });
    expect(findTwin(await ordered(), ids[1])).toBeNull();
    // Set it aside: it now sits right behind the other Sol Ring.
    await moveStackNextTo(ids[0], ids[3]);
    expect((await ordered()).map((i) => i.entry.scryfallId)).toEqual(['opt', 'bolt', 'sol2', 'sol1']);
    expect(findTwin(await ordered(), ids[0])).toBeNull();
    await undoLast();
    expect((await ordered()).map((i) => i.entry.scryfallId)).toEqual(['sol1', 'opt', 'bolt', 'sol2']);
  });
});

describe('editing wishes', () => {
  it('changes the printing, any printing, the deck it is for, and removes several at once', async () => {
    await db.cardCache.bulkPut([card('bolt1', 'Lightning Bolt'), card('bolt2', 'Lightning Bolt')]);
    const deck = await createDeck({ name: 'Brew', decklist: '', cards: [], building: true });
    const w = await addWish({ scryfallId: 'bolt1', quantity: 2, anyPrinting: true });
    await updateWish(w.id, { scryfallId: 'bolt2', finish: 'foil', quantity: 3, deckId: deck.id });
    let e = (await db.entries.get(w.id))!;
    expect([e.scryfallId, e.finish, e.quantity, e.locationId, e.anyPrinting]).toEqual(['bolt2', 'foil', 3, deck.id, true]);
    await updateWish(w.id, { anyPrinting: false, deckId: '' });
    e = (await db.entries.get(w.id))!;
    expect([e.locationId, 'anyPrinting' in e]).toEqual(['wishlist', false]);
    await updateWish(w.id, { anyPrinting: true });
    expect(await fulfillWish(w.id)).toBe('inbox');
    expect('anyPrinting' in (await db.entries.get(w.id))!).toBe(false);
    const a = await addWish({ scryfallId: 'bolt1' });
    const b = await addWish({ scryfallId: 'bolt2' });
    await removeWishes([a.id, b.id]);
    expect(await db.entries.where('locationType').equals('wish').count()).toBe(0);
    await undoLast();
    expect(await db.entries.where('locationType').equals('wish').count()).toBe(2);
  });
});

describe('decks you are building', () => {
  it('plans cards (owned or not), fills the plan as cards arrive, and keeps only what is still to get on the wishlist', async () => {
    // Two printings of Sol Ring (same card), one Rhystic Study you don't own.
    await db.cardCache.bulkPut([card('sol1', 'Sol Ring', { oracle_id: 'o-sol' }), card('sol2', 'Sol Ring', { oracle_id: 'o-sol' }), card('study', 'Rhystic Study', { oracle_id: 'o-study' })]);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'sol2', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    const fields = (id: string) => ({ scryfallId: id, finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en', tags: [] });
    const deck = await createDeck({ name: 'Brew', decklist: '2 Sol Ring\n1 Rhystic Study', cards: [{ fields: fields('sol1'), quantity: 2 }, { fields: fields('study'), quantity: 1 }], building: true });
    // Nothing is in the deck yet; all of it is planned.
    expect(await entriesAt('out', deck.id)).toHaveLength(0);
    const plan = await entriesAt('wish', deck.id);
    expect(plan.map((e) => [e.scryfallId, e.quantity]).sort()).toEqual([['sol1', 2], ['study', 1]]);

    // You own one Sol Ring (another printing): it covers one copy; the rest is to get.
    const cards = new Map((await db.cardCache.toArray()).map((c) => [c.id, c]));
    const cov = planCoverage(plan, await db.entries.where('locationType').equals('bag').toArray(), cards, await db.pullLists.toArray());
    const solPlan = plan.find((e) => e.scryfallId === 'sol1')!;
    expect(cov.get(solPlan.id)).toMatchObject({ covered: 1, short: 1 });
    expect(wantedCount(plan, cov)).toBe(2);

    // Taking the owned copy from the bag fills one planned Sol Ring (any printing counts).
    const owned = (await entriesAt('bag', bag.id))[0];
    await pullIntoDeck(deck.id, owned.id, 1);
    expect((await entriesAt('wish', deck.id)).find((e) => e.scryfallId === 'sol1')).toMatchObject({ quantity: 1 });

    // "Got it" on a card still to get: it goes straight into the deck and off the plan.
    const study = (await entriesAt('wish', deck.id)).find((e) => e.scryfallId === 'study')!;
    expect(await fulfillWish(study.id)).toBe('deck');
    const inDeck = await entriesAt('out', deck.id);
    expect(inDeck.map((e) => e.scryfallId).sort()).toEqual(['sol2', 'study']);
    expect((await entriesAt('wish', deck.id)).map((e) => e.scryfallId)).toEqual(['sol1']);

    // "Got one" saying which printing you got (planned as any printing): that printing goes in, the plan
    // loses one copy, and it's one undo step.
    const lastSol = (await entriesAt('wish', deck.id))[0];
    expect(await fulfillWish(lastSol.id, 1, { scryfallId: 'sol2', finish: 'foil' })).toBe('deck');
    expect(await entriesAt('wish', deck.id)).toHaveLength(0);
    expect((await entriesAt('out', deck.id)).find((e) => e.finish === 'foil')).toMatchObject({ scryfallId: 'sol2', quantity: 1 });
    await undoLast();
    expect((await entriesAt('wish', deck.id)).map((e) => [e.scryfallId, e.quantity])).toEqual([['sol1', 1]]);

    // A paper deck (not building) still adds its cards as owned, in the deck.
    const paper = await createDeck({ name: 'Paper', decklist: '1 Rhystic Study', cards: [{ fields: fields('study'), quantity: 1 }] });
    expect(await entriesAt('out', paper.id)).toHaveLength(1);
    expect(await entriesAt('wish', paper.id)).toHaveLength(0);
  });

  it('shares spare copies between decks (oldest deck first) and deleting a deck drops its plan', async () => {
    await db.cardCache.bulkPut([card('sol', 'Sol Ring', { oracle_id: 'o-sol' })]);
    await write((w) => addToLocation(w, { scryfallId: 'sol', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'inbox', 'inbox'));
    const f = { scryfallId: 'sol', finish: 'nonfoil' as const, condition: 'NM' as const, language: 'en', tags: [] };
    const a = await createDeck({ name: 'A', decklist: '', cards: [{ fields: f, quantity: 1 }], building: true });
    await new Promise((r) => setTimeout(r, 2));
    const b = await createDeck({ name: 'B', decklist: '', cards: [{ fields: f, quantity: 1 }], building: true });
    const wishes = await db.entries.where('locationType').equals('wish').toArray();
    const cov = planCoverage(wishes, await entriesAt('inbox', 'inbox'), new Map([['sol', card('sol', 'Sol Ring', { oracle_id: 'o-sol' })]]), await db.pullLists.toArray());
    expect(cov.get(wishes.find((w) => w.locationId === a.id)!.id)).toMatchObject({ covered: 1, short: 0 });
    expect(cov.get(wishes.find((w) => w.locationId === b.id)!.id)).toMatchObject({ covered: 0, short: 1 });
    await deletePullList(b.id);
    expect(await entriesAt('wish', b.id)).toHaveLength(0);
  });
});

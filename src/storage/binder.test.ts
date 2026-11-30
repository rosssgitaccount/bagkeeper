import { beforeEach, describe, expect, it } from 'vitest';
import { binderBelowThreshold, binderCandidates, describeBinderPull, isBinderWorthy, splitForBinder } from './binder';
import type { CachedCard, Entry } from '../db/types';
import { BINDER_ID } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { db } from '../db/db';
import { clearLocalDatabase } from '../db/backup';
import { addToLocation, commitImport, createBag, createBox, createPullList, moveEntries, returnDeck, setPickPulled, undoImport } from '../db/repo';
import { write } from '../db/write';
import { autoFill } from '../import/allocator';
import { toSlotBoxes } from './slots';
import { planReturn } from '../pull/match';

function card(id: string, name: string, usd: string | null, extra: Partial<CachedCard> = {}): CachedCard {
  return { id, name, set: 'tst', set_name: 'Test', collector_number: id, rarity: 'rare', colors: [], color_identity: [], cmc: 1, type_line: 'Artifact', prices: { usd }, layout: 'normal', fetchedAt: Date.now(), ...extra };
}

function item(c: CachedCard | undefined, entry: Partial<Entry>, locSort = 0, locationLabel = 'B1-R1-01'): SearchItem {
  return {
    entry: { id: entry.id ?? Math.random().toString(36), scryfallId: c?.id ?? '?', locationType: 'bag', locationId: 'b1', quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0, ...entry },
    card: c,
    name: c?.name ?? '?',
    nameNorm: (c?.name ?? '?').toLowerCase(),
    groupKey: c?.id ?? '?',
    locationLabel,
    locSort,
  } as SearchItem;
}

describe('binder flagging', () => {
  it('flags only cards strictly over the threshold, using the finish price', () => {
    expect(isBinderWorthy(card('a', 'A', '5.01'), 'nonfoil', 5)).toBe(true);
    expect(isBinderWorthy(card('a', 'A', '5.00'), 'nonfoil', 5)).toBe(false);
    expect(isBinderWorthy(card('a', 'A', null), 'nonfoil', 5)).toBe(false);
    expect(isBinderWorthy(card('a', 'A', '1.00', { prices: { usd: '1.00', usd_foil: '12.00' } }), 'foil', 5)).toBe(true);
    expect(isBinderWorthy(card('a', 'A', '1.00', { prices: { usd: '1.00', usd_foil: '12.00' } }), 'nonfoil', 5)).toBe(false);
    expect(isBinderWorthy(card('a', 'A', '50.00'), 'nonfoil', 0)).toBe(false);
  });

  it('lists candidates in bags and the Inbox in walking order, and binder cards that dropped below', () => {
    const cheap = card('c', 'Cheap', '0.25');
    const ring = card('r', 'Sol Ring', '6.00');
    const rag = card('g', 'Ragavan', '45.00');
    const items = [
      item(rag, { locationType: 'bag' }, 2, 'B1-R1-02'),
      item(ring, { locationType: 'bag' }, 1, 'B1-R1-01'),
      item(cheap, { locationType: 'bag' }, 1),
      item(rag, { locationType: 'out' }, 5),
      item(ring, { locationType: 'inbox' }, 1e9, 'Inbox'),
      item(card('d', 'Dropped', '3.00'), { locationType: 'binder', locationId: BINDER_ID }),
      item(rag, { locationType: 'binder', locationId: BINDER_ID }),
    ];
    expect(binderCandidates(items, 5).map((i) => `${i.name}@${i.locationLabel}`)).toEqual(['Sol Ring@B1-R1-01', 'Ragavan@B1-R1-02', 'Sol Ring@Inbox']);
    expect(binderBelowThreshold(items, 5).map((i) => i.name)).toEqual(['Dropped']);
  });

  it('splits an import into bag rows and binder picks with stack positions', () => {
    const rows = [
      { quantity: 2, card: card('c', 'Cheap', '0.10'), finish: 'nonfoil' as const },
      { quantity: 1, card: card('g', 'Ragavan', '45.10'), finish: 'nonfoil' as const },
      { quantity: 3, card: card('c2', 'Cheap 2', '0.10'), finish: 'nonfoil' as const },
      { quantity: 2, card: card('r', 'Sol Ring', '6.20'), finish: 'nonfoil' as const },
    ];
    const { bagRows, picks } = splitForBinder(rows, 5);
    expect(bagRows).toEqual([0, 2]);
    expect(picks.map((p) => [p.name, p.from, p.to])).toEqual([
      ['Ragavan', 3, 3],
      ['Sol Ring', 7, 8],
    ]);
    expect(describeBinderPull(picks, 5)).toBe(
      'Pull 3 cards over $5.00 out of the stack for the binder first: #3 Ragavan ($45.10), #7–8 Sol Ring ×2 ($6.20 each)',
    );
    expect(splitForBinder(rows, 0).picks).toEqual([]);
  });
});

describe('binder location', () => {
  beforeEach(async () => {
    await clearLocalDatabase();
  });

  it('imports valuable rows straight to the Binder, bags the rest, and undoes both', async () => {
    const box = await createBox({ type: 'monster3200' });
    const cheap = card('c', 'Cheap', '0.10');
    const rag = card('g', 'Ragavan', '45.00');
    await db.cardCache.bulkPut([cheap, rag]);
    const plan = autoFill(['Cheap', 'Cheap'], { boxId: box.id, row: 1, position: 1 }, [], toSlotBoxes([box]), { defaultCapacity: 75, maxBagsPerRow: 0 });
    const batch = await commitImport({
      rows: [{ row: { line: 1, name: 'Cheap', quantity: 2, finish: 'nonfoil', condition: 'NM', language: 'en' }, card: cheap }],
      binderRows: [{ row: { line: 2, name: 'Ragavan', quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en' }, card: rag }],
      binderInstruction: 'Pull 1 card',
      source: 'manabox',
      targetMode: 'autofill',
      plan,
    });
    expect(batch.counts).toMatchObject({ cards: 3, binder: 1 });
    expect(batch.instructions?.[0]).toBe('Pull 1 card');
    expect(batch.instructions?.[1]).toMatch(/^Cards 1–2 → B1-R1-01/);
    const inBinder = await db.entries.where('[locationType+locationId]').equals(['binder', BINDER_ID]).toArray();
    expect(inBinder.map((e) => [e.scryfallId, e.quantity])).toEqual([['g', 1]]);
    await undoImport(batch.id);
    expect(await db.entries.count()).toBe(0);
  });

  it('an import with only binder cards needs no bag plan', async () => {
    const rag = card('g', 'Ragavan', '45.00');
    await db.cardCache.put(rag);
    const batch = await commitImport({
      rows: [],
      binderRows: [{ row: { line: 1, name: 'Ragavan', quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en' }, card: rag }],
      source: 'text',
      targetMode: 'recommended',
    });
    expect(batch.instructions).toEqual(['1 cards → Binder']);
    expect(await db.entries.where('locationType').equals('inbox').count()).toBe(0);
  });

  it('moves cards from bags to the Binder, and deck pulls from the Binder go back to it', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await db.cardCache.put(card('g', 'Ragavan, Nimble Pilferer', '45.00'));
    const e = await write((w) => addToLocation(w, { scryfallId: 'g', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    await moveEntries([{ entryId: e.entry.id }], 'binder', BINDER_ID);
    expect(await db.entries.where('[locationType+locationId]').equals(['bag', bag.id]).count()).toBe(0);

    const list = await createPullList({ name: 'Deck', decklist: '1 Ragavan, Nimble Pilferer', exactPrinting: false, ignoreBasics: false });
    expect(list.picks.map((p) => p.locationType)).toEqual(['binder']);
    await setPickPulled(list.id, list.picks.map((p) => p.id), true);
    expect(await db.entries.where('[locationType+locationId]').equals(['binder', BINDER_ID]).count()).toBe(0);
    await returnDeck(list.id, 'original');
    const back = await db.entries.where('[locationType+locationId]').equals(['binder', BINDER_ID]).toArray();
    expect(back.map((x) => x.quantity)).toEqual([1]);
  });

  it('planReturn sends binder-origin cards back to the Binder only in original mode', () => {
    const out = [{ id: 'x', quantity: 1, originLocationType: 'binder' as const, originLocationId: BINDER_ID }];
    expect(planReturn(out, new Set(), 'original')[0]).toMatchObject({ destType: 'binder', destId: BINDER_ID });
    expect(planReturn(out, new Set(), 'inbox')[0]).toMatchObject({ destType: 'inbox' });
  });
});

describe('value flags', () => {
  it('flags sleeve-worthy and binder cards', async () => {
    const { valueFlag } = await import('./binder');
    const s = { binderThreshold: 5, sleeveThreshold: 2 };
    expect(valueFlag(card('a', 'A', '1.99'), 'nonfoil', s)).toBeNull();
    expect(valueFlag(card('a', 'A', '2.00'), 'nonfoil', s)).toEqual({ kind: 'sleeve', price: 2 });
    expect(valueFlag(card('a', 'A', '5.00'), 'nonfoil', s)).toEqual({ kind: 'sleeve', price: 5 });
    expect(valueFlag(card('a', 'A', '5.01'), 'nonfoil', s)?.kind).toBe('binder');
    expect(valueFlag(card('a', 'A', '3.00'), 'nonfoil', { binderThreshold: 5, sleeveThreshold: 0 })).toBeNull();
    expect(valueFlag(card('a', 'A', null), 'nonfoil', s)).toBeNull();
  });
});

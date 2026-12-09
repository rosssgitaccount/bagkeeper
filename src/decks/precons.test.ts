import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import type { OwnedCard } from './owned';
import { ownedByPrinting, planPreconPrintings, preconToText, scorePrecon, type Precon } from './precons';
import { setProgress } from './sets';
import { nameKey } from '../lib/text';

const names = ['Nicol Bolas, Planeswalker', 'Lightning Bolt', 'Mountain', 'Your Inescapable Doom'];
const deck: Precon = {
  id: 'ArchenemyNicolBolas_E01',
  name: 'Archenemy Nicol Bolas',
  code: 'E01',
  type: 'Archenemy Deck',
  date: '2017-06-16',
  cards: [
    [1, 0, 'bolas-e01', 'm'],
    [3, 1, 'bolt-e01', 'm'],
    [10, 2, 'mountain-e01', 'm'],
    [1, 3, 'scheme', 'x'],
  ],
};

function entry(scryfallId: string, quantity: number, locationType: Entry['locationType'] = 'bag'): Entry {
  return { id: `e-${scryfallId}-${locationType}`, scryfallId, locationType, locationId: 'b1', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0 } as Entry;
}
const named = (pairs: [string, number][]): Map<string, OwnedCard> => new Map(pairs.map(([n, q]) => [nameKey(n), { quantity: q, scryfallId: 'x', places: [] }]));

describe('precon progress', () => {
  it('counts exact printings and any printing separately', () => {
    // 2 exact Bolts plus 2 Bolts from another set; Bolas only in another printing; a deck copy doesn't count.
    const byPrinting = ownedByPrinting([entry('bolt-e01', 2), entry('bolt-m10', 2), entry('bolas-m19', 1), entry('scheme', 1, 'out')]);
    expect(byPrinting.get('scheme')).toBeUndefined();
    const s = scorePrecon(deck, names, byPrinting, named([['lightning bolt', 4], ['nicol bolas, planeswalker', 1]]), { basics: false, extras: true });
    // Counted: Bolas 1 + Bolt 3 + scheme 1 = 5 (Mountains left out).
    expect(s.total).toBe(5);
    expect(s.exact).toBe(2);
    expect(s.any).toBe(4);
    const bolt = s.lines.find((l) => l.name === 'Lightning Bolt')!;
    expect([bolt.exact, bolt.any]).toEqual([2, 3]);
    expect(s.lines.find((l) => l.basic)!.counted).toBe(false);
    // Without schemes, and with basics.
    expect(scorePrecon(deck, names, byPrinting, new Map(), { basics: true, extras: false }).total).toBe(14);
  });

  it('writes a decklist with your printing where you have it', () => {
    const s = scorePrecon(deck, names, new Map([['bolt-e01', 3]]), new Map(), { basics: false, extras: true });
    const cards = new Map([['bolt-e01', { id: 'bolt-e01', set: 'e01', collector_number: '42' } as CachedCard]]);
    expect(preconToText(s.lines, cards, { onlyCounted: true }).split('\n')).toEqual(['1 Nicol Bolas, Planeswalker', '3 Lightning Bolt (E01) 42', '1 Your Inescapable Doom']);
  });
});

describe('set progress', () => {
  it('counts each collector number once against the set size', () => {
    const item = (set: string, num: string, quantity: number, locationType: Entry['locationType'] = 'bag'): SearchItem =>
      ({ entry: { ...entry(`${set}-${num}`, quantity, locationType) }, card: { id: `${set}-${num}`, set, collector_number: num, name: num } as CachedCard, name: num, nameNorm: num, groupKey: num, locationLabel: '', locSort: 0 }) as SearchItem;
    const rows = setProgress([item('e01', '1', 2), item('e01', '1', 1, 'binder'), item('e01', '2', 1), item('m19', '5', 1), item('m19', '6', 1, 'out')], [
      { code: 'e01', name: 'Archenemy: Nicol Bolas', card_count: 106 },
      { code: 'm19', name: 'Core Set 2019', card_count: 280 },
    ]);
    const e01 = rows.find((r) => r.code === 'e01')!;
    expect(e01).toMatchObject({ owned: 2, total: 106, copies: 4, name: 'Archenemy: Nicol Bolas' });
    expect(rows.find((r) => r.code === 'm19')).toMatchObject({ owned: 1, copies: 1 });
  });
});

describe('putting copies on a precon printing', () => {
  const names = ['Sol Ring', 'Island', 'Hashaton, Scarab’s Fist', 'Desert'];
  const deck: Precon = {
    id: 'x',
    name: 'Test',
    code: 'TST',
    type: 'Commander Deck',
    cards: [
      [1, 0, 'ring-tst', 'm'],
      [3, 1, 'isl-a', 'm'],
      [2, 1, 'isl-b', 'm'],
      [1, 2, 'hash-foil', 'c', 1],
    ],
  };
  const stack = (id: string, scryfallId: string, name: string, quantity = 1, finish: Entry['finish'] = 'nonfoil') => ({ entry: { id, scryfallId, finish, quantity }, name });

  it('moves each card to the precon printing and finish', () => {
    const plan = planPreconPrintings(deck, names, [stack('e1', 'ring-c21', 'Sol Ring'), stack('e2', 'hash-plain', 'Hashaton, Scarab’s Fist')]);
    expect(plan.changes).toEqual([
      { entryId: 'e1', name: 'Sol Ring', quantity: 1, from: { scryfallId: 'ring-c21', finish: 'nonfoil' }, to: { scryfallId: 'ring-tst', finish: 'nonfoil' } },
      { entryId: 'e2', name: 'Hashaton, Scarab’s Fist', quantity: 1, from: { scryfallId: 'hash-plain', finish: 'nonfoil' }, to: { scryfallId: 'hash-foil', finish: 'foil' } },
    ]);
    expect(plan.other).toEqual([]);
  });

  it('keeps what is already right, splits a stack over printings and leaves the rest', () => {
    const plan = planPreconPrintings(deck, names, [stack('a', 'isl-a', 'Island', 2), stack('b', 'isl-z', 'Island', 4), stack('d', 'desert-mh3', 'Desert'), stack('r', 'ring-tst', 'Sol Ring')]);
    expect(plan.matching).toBe(3);
    expect(plan.changes.map((c) => [c.entryId, c.to.scryfallId, c.quantity])).toEqual([
      ['b', 'isl-a', 1],
      ['b', 'isl-b', 2],
    ]);
    expect(plan.other).toEqual([
      { entryId: 'b', name: 'Island', quantity: 1 },
      { entryId: 'd', name: 'Desert', quantity: 1 },
    ]);
  });
});

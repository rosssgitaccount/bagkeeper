import { describe, expect, it } from 'vitest';
import type { BinderDef, CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { layoutBinder, planBinder, sortBinder, withSectionPages, type BinderLayoutInput } from './binderPages';
import { arrangeAll, arrangePart, fillPockets, movePocket, pagesFromSlots } from './binderSlots';

function item(id: string, name: string, quantity: number, seq: number, usd: string, colors: string[] = [], type = 'Instant'): SearchItem {
  const card = { id, name, set: 'tst', set_name: 'T', collector_number: '1', rarity: 'rare', colors, color_identity: colors, cmc: 2, type_line: type, prices: { usd }, layout: 'normal', fetchedAt: 0 } as CachedCard;
  const entry = { id: `e${id}`, scryfallId: id, locationType: 'binder', locationId: 'binder', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0, bagSeq: seq } as Entry;
  return { entry, card, name, nameNorm: name.toLowerCase(), groupKey: id, locationLabel: 'Binder', locSort: 0 };
}

const base: BinderLayoutInput = { cols: 2, rows: 2, sort: 'added', stackCopies: false, sectionPages: true, type: 'ring', sheets: 0 };
const items = [item('c', 'Cyclonic Rift', 1, 2, '38', ['U']), item('a', 'Ancient Tomb', 3, 1, '125', [], 'Land'), item('b', 'Birds of Paradise', 1, 3, '8', ['G'], 'Creature — Bird')];
const names = (pages: { pockets: { item: SearchItem }[] }[]) => pages.map((p) => p.pockets.map((k) => k.item.name[0]).join(''));

const colorCards = [
  item('1', 'Forest', 1, 0, '0', [], 'Basic Land — Forest'),
  item('2', 'Sol Ring', 1, 0, '1', [], 'Artifact'),
  item('3', 'Lightning Helix', 1, 0, '1', ['R', 'W'], 'Instant'),
  item('4', 'Swords to Plowshares', 1, 0, '1', ['W']),
  item('5', 'Counterspell', 1, 0, '1', ['U']),
  item('6', 'Brainstorm', 1, 0, '1', ['U']),
  item('7', 'Command Tower', 1, 0, '1', [], 'Land'),
  item('8', 'Llanowar Elves', 1, 0, '1', ['G'], 'Creature — Elf'),
  item('9', 'Dark Ritual', 1, 0, '1', ['B']),
  item('10', 'Lightning Bolt', 1, 0, '1', ['R']),
];

describe('binder pages', () => {
  it('fills pockets in the order cards went in, one per copy, then starts a new page', () => {
    expect(names(layoutBinder(items, base).pages)).toEqual(['AAAC', 'B']);
  });

  it('works with any pocket layout, like 2 × 1', () => {
    expect(names(layoutBinder(items, { ...base, cols: 2, rows: 1 }).pages)).toEqual(['AA', 'AC', 'B']);
  });

  it('can stack copies in one pocket and sort by name or price', () => {
    expect(layoutBinder(items, { ...base, stackCopies: true, sort: 'name' }).pages[0].pockets.map((p) => [p.item.name[0], p.quantity])).toEqual([
      ['A', 3],
      ['B', 1],
      ['C', 1],
    ]);
    expect(names(layoutBinder(items, { ...base, cols: 3, rows: 3, stackCopies: true, sort: 'price' }).pages)).toEqual(['ACB']);
  });

  it('sorts by color in WUBRG order, then multicolor, colorless and lands, A–Z in each', () => {
    expect(sortBinder(colorCards, 'color').map((x) => `${x.section}:${x.item.name}`)).toEqual([
      'White:Swords to Plowshares',
      'Blue:Brainstorm',
      'Blue:Counterspell',
      'Black:Dark Ritual',
      'Red:Lightning Bolt',
      'Green:Llanowar Elves',
      'Multicolor:Lightning Helix',
      'Colorless:Sol Ring',
      'Lands:Command Tower',
      'Lands:Forest',
    ]);
    const ring = layoutBinder(colorCards, { ...base, cols: 3, rows: 3, sort: 'color' });
    expect(ring.pages.map((p) => p.sections.join())).toEqual(['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Lands']);
    expect(layoutBinder(colorCards, { ...base, cols: 3, rows: 3, sort: 'color', sectionPages: false }).pages.map((p) => p.pockets.length)).toEqual([9, 1]);
  });

  it('sorts by card type and by land / nonland', () => {
    expect(sortBinder(items, 'type').map((x) => x.section)).toEqual(['Creatures', 'Instants', 'Lands']);
    expect(sortBinder(items, 'land').map((x) => `${x.section}:${x.item.name[0]}`)).toEqual(['Nonland:B', 'Nonland:C', 'Lands:A']);
  });
});

describe('fixed binders', () => {
  const fixed: BinderLayoutInput = { ...base, type: 'fixed', sort: 'color', cols: 2, rows: 1, sheets: 20 };

  it('divides the pages evenly among the sections', () => {
    const { plan, totalPages } = planBinder(colorCards, fixed);
    expect(totalPages).toBe(40);
    expect(plan!.sections.map((s) => s.pages)).toEqual([5, 5, 5, 5, 5, 5, 5, 5]);
    // 42 pages over 8 sections: the first two get the extra pages.
    expect(planBinder(colorCards, { ...fixed, sheets: 21 }).plan!.sections.map((s) => s.pages)).toEqual([6, 6, 5, 5, 5, 5, 5, 5]);
    // More sections than pages: no plan.
    expect(planBinder(colorCards, { ...fixed, sheets: 2 }).plan).toBeNull();
  });

  it('lets one section have more pages, taken from the sections after it', () => {
    const { plan } = planBinder(colorCards, fixed);
    const more = withSectionPages(plan!, 'Blue', 8);
    expect(more.sections.map((s) => s.pages)).toEqual([5, 8, 5, 5, 5, 5, 5, 2]);
    expect(more.sections.reduce((t, s) => t + s.pages, 0)).toBe(40);
    expect(withSectionPages(more, 'Blue', 3).sections.map((s) => s.pages)).toEqual([5, 3, 5, 5, 5, 5, 5, 7]);
  });

  it('lays each section out in its own pages', () => {
    const { plan } = planBinder(colorCards, fixed);
    const layout = layoutBinder(colorCards, { ...fixed, plan: plan! });
    expect(layout.pages).toHaveLength(40);
    expect(layout.sections.find((s) => s.label === 'Blue')!.firstPage).toBe(6);
  });
});

describe('binder pockets', () => {
  const ring: BinderDef = { id: 'b', name: 'B', cols: 2, rows: 1, type: 'ring', sheets: 0, sort: 'color', stackCopies: false, sectionPages: true, createdAt: 0 };
  const withSlots = (i: SearchItem, slots: number[]): SearchItem => ({ ...i, entry: { ...i.entry, binderSlots: slots } });

  it('lays a binder out from scratch in sort order the first time', () => {
    const slots = fillPockets(colorCards, ring);
    // White on page 1, Blue (2 cards) on page 2, …: each section starts a new page.
    expect(slots.get('e4')).toEqual([0]);
    expect([slots.get('e6'), slots.get('e5')]).toEqual([[2], [3]]);
  });

  it('keeps every card in its pocket and fills holes when a card comes in', () => {
    const placed = fillPockets(colorCards, ring);
    // Brainstorm (pocket 2) was taken out: its pocket is now a hole.
    const after = colorCards.filter((c) => c.entry.id !== 'e6').map((c) => withSlots(c, placed.get(c.entry.id)!));
    expect(fillPockets(after, ring).size).toBe(0);
    // A new blue card fills Blue's hole; nothing else moves.
    const ponder = item('p', 'Ponder', 1, 0, '1', ['U']);
    const next = fillPockets([...after, ponder], ring);
    expect([...next.keys()]).toEqual(['ep']);
    expect(next.get('ep')).toEqual([2]);
    // A card whose section is full takes the first hole anywhere.
    const red = fillPockets([...after, item('r', 'Shock', 1, 0, '1', ['R']), item('r2', 'Lava Spike', 1, 0, '1', ['R'])], ring);
    expect([red.get('er2'), red.get('er')]).toEqual([[7], [1]]);
    // A section with no pages yet starts a new page at the back (ring binders).
    const noLands = after.filter((c) => !/Land/.test(c.card?.type_line ?? ''));
    const wasteland = fillPockets([...noLands, item('q', 'Wasteland', 1, 0, '1', [], 'Land')], ring);
    expect(wasteland.get('eq')).toEqual([14]);
  });

  it('gives a stack that grew more pockets, and frees the last ones when it shrinks', () => {
    const placed = fillPockets(colorCards, ring);
    const bolts = colorCards.map((c) => withSlots(c, placed.get(c.entry.id)!)).map((c) => (c.entry.id === 'e10' ? { ...c, entry: { ...c.entry, quantity: 2 } } : c));
    const grown = fillPockets(bolts, ring).get('e10')!;
    expect(grown).toHaveLength(2);
    expect(grown[0]).toBe(placed.get('e10')![0]);
    const shrunk = fillPockets(bolts.map((c) => (c.entry.id === 'e10' ? { ...withSlots(c, grown), entry: { ...c.entry, quantity: 1, binderSlots: grown } } : c)), ring).get('e10');
    expect(shrunk).toEqual([grown[0]]);
  });

  it('shows empty pockets as holes and cards past the end as not fitting', () => {
    const cards = [withSlots(colorCards[3], [0]), withSlots(colorCards[4], [3]), withSlots(colorCards[5], [9])];
    const view = pagesFromSlots(cards, { ...ring, type: 'fixed', sheets: 1 });
    expect(view.pages).toHaveLength(2);
    expect(view.pages[1].pockets[0]).toBeUndefined();
    expect(view.pages[1].pockets[1]?.item.name).toBe('Counterspell');
    expect(view.overflow.map((p) => p.item.name)).toEqual(['Brainstorm']);
  });
});

describe('section order and color-then-price', () => {
  const cards = [
    item('1', 'Sol Ring', 1, 0, '2', [], 'Artifact'),
    item('2', 'Lightning Helix', 1, 0, '1', ['R', 'W'], 'Instant'),
    item('3', 'Command Tower', 1, 0, '1', [], 'Land'),
    item('4', 'Swords to Plowshares', 1, 0, '1', ['W']),
    item('5', 'Brainstorm', 1, 0, '1', ['U']),
    item('6', 'Force of Will', 1, 0, '80', ['U']),
  ];

  it('puts the sections you list first, in your order', () => {
    const order = ['Multicolor', 'Lands'];
    expect([...new Set(sortBinder(cards, 'color', order).map((x) => x.section))]).toEqual(['Multicolor', 'Lands', 'White', 'Blue', 'Colorless']);
    const fixed: BinderLayoutInput = { ...base, type: 'fixed', sort: 'color', sheets: 20, sectionOrder: order };
    expect(planBinder(cards, fixed).plan!.sections.map((s) => s.label).slice(0, 3)).toEqual(['Multicolor', 'Lands', 'White']);
  });

  it('sorts by color, then price (most valuable first)', () => {
    expect(sortBinder(cards, 'color-price').filter((x) => x.section === 'Blue').map((x) => x.item.name)).toEqual(['Force of Will', 'Brainstorm']);
  });
});

describe('re-arranging one page or section', () => {
  const ring: BinderDef = { id: 'b', name: 'B', cols: 2, rows: 2, type: 'ring', sheets: 0, sort: 'color', stackCopies: false, sectionPages: true, createdAt: 0 };
  const at = (i: SearchItem, slots: number[]): SearchItem => ({ ...i, entry: { ...i.entry, binderSlots: slots } });
  const swords = colorCards[3];
  const counter = colorCards[4];
  const brainstorm = colorCards[5];
  const bolt = colorCards[9];
  const ponder = item('p', 'Ponder', 1, 0, '1', ['U']);

  it('sorts just one page and moves its gaps to the end of the page', () => {
    const cards = [at(brainstorm, [1]), at(swords, [2]), at(counter, [3]), at(bolt, [4])];
    const moves = arrangePart(cards, ring, { page: 1 });
    expect(moves.get('e4')).toEqual([0]);
    expect(moves.has('e10')).toBe(false);
    const blue = [moves.get('e5') ?? [3], moves.get('e6') ?? [1]].flat().sort();
    expect(blue).toEqual([1, 2]);
    expect(arrangePart([...cards.filter((c) => c.entry.id === 'e10')], ring, { page: 1 }).size).toBe(0);
  });

  it('sorts just one section into its pages and leaves other sections alone', () => {
    const cards = [at(swords, [0]), at(counter, [1]), at(bolt, [4]), at(brainstorm, [5]), at(ponder, [7])];
    const moves = arrangePart(cards, ring, { section: 'Blue' });
    expect(moves.has('e4')).toBe(false);
    expect(moves.has('e10')).toBe(false);
    const after = cards.map((c) => moves.get(c.entry.id) ?? c.entry.binderSlots!);
    expect(after.slice(0, 1).concat(after.slice(2, 3))).toEqual([[0], [4]]);
    expect([after[1], after[3], after[4]].flat().sort()).toEqual([1, 2, 3]);
    // Doing it again changes nothing.
    const again = cards.map((c) => at(c, moves.get(c.entry.id) ?? c.entry.binderSlots!));
    expect(arrangePart(again, ring, { section: 'Blue' }).size).toBe(0);
  });
});

describe('moving cards by hand', () => {
  const b: BinderDef = { id: 'b', name: 'B', cols: 2, rows: 2, type: 'ring', sheets: 1, sort: 'custom', stackCopies: false, sectionPages: true, createdAt: 0 };
  const at = (i: SearchItem, slots: number[]): SearchItem => ({ ...i, entry: { ...i.entry, binderSlots: slots } });
  const bolt = at(item('x', 'Lightning Bolt', 2, 0, '1', ['R']), [0, 1]);
  const opt = at(item('y', 'Opt', 1, 0, '1', ['U']), [2]);

  it('moves a card to an empty pocket, or swaps with the card there', () => {
    expect(movePocket([bolt, opt], b, 2, 5)).toEqual(new Map([['ey', [5]]]));
    // One Bolt copy (pocket 1) swaps with Opt (pocket 2); the other copy stays put.
    expect(movePocket([bolt, opt], b, 1, 2)).toEqual(new Map([['ex', [0, 2]], ['ey', [1]]]));
    // Nothing to move, or off the end of the binder.
    expect(movePocket([bolt, opt], b, 4, 0).size).toBe(0);
    expect(movePocket([bolt, opt], b, 0, 8).size).toBe(0);
  });

  it('keeps your layout with the custom sort: Re-arrange only closes the gaps, new cards fill the first hole', () => {
    const layout = [at(item('a', 'Zzz', 1, 0, '1'), [3]), at(item('c', 'Aaa', 1, 0, '1'), [1])];
    const all = arrangeAll(layout, b);
    expect([all.get('ec'), all.get('ea')]).toEqual([[0], [1]]);
    const fresh = fillPockets([...layout, item('n', 'New', 1, 5, '1')], b);
    expect(fresh.get('en')).toEqual([0]);
  });
});

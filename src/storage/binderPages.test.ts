import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { layoutBinder, planBinder, sortBinder, type BinderLayoutInput } from './binderPages';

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
  const fixed: BinderLayoutInput = { ...base, type: 'fixed', sort: 'color', cols: 2, rows: 1, sheets: 10 };
  const blues = Array.from({ length: 5 }, (_, k) => item(`u${k}`, `Blue ${k}`, 1, 0, '1', ['U']));

  it('budgets pages for every color section, sharing spare pages by size', () => {
    const { plan, neededPages, totalPages } = planBinder([...colorCards, ...blues], fixed);
    expect(totalPages).toBe(20);
    // 8 sections need 1 page each, Blue (7 cards, 2 per page) needs 4: 11.
    expect(neededPages).toBe(11);
    expect(plan!.sections.reduce((s, x) => s + x.pages, 0)).toBe(20);
    const pages = Object.fromEntries(plan!.sections.map((x) => [x.label, x.pages]));
    expect(pages.Blue).toBeGreaterThan(pages.White);
    expect(Object.values(pages).every((n) => n >= 1)).toBe(true);
  });

  it('places each section in its own pages and lists cards that outgrow them', () => {
    const { plan } = planBinder(colorCards, fixed);
    const layout = layoutBinder([...colorCards, ...blues, ...blues.map((_, k) => item(`v${k}`, `Blue x${k}`, 1, 0, '1', ['U']))], { ...fixed, plan: plan! });
    expect(layout.needsPlan).toBe(false);
    expect(layout.pages).toHaveLength(20);
    const blue = layout.sections.find((s) => s.label === 'Blue')!;
    // Blue gets the pages after White, whatever happens to the other colors.
    expect(blue.firstPage).toBe(1 + plan!.sections[0].pages);
    expect(layout.overflow.length).toBe(Math.max(0, 12 - blue.capacity));
    expect(layout.overflow.every((p) => p.section === 'Blue')).toBe(true);
  });

  it('asks for a plan when there is none or the layout changed, and refuses when it cannot fit', () => {
    expect(layoutBinder(colorCards, fixed).needsPlan).toBe(true);
    const { plan } = planBinder(colorCards, fixed);
    expect(layoutBinder(colorCards, { ...fixed, cols: 3, plan: plan! }).needsPlan).toBe(true);
    expect(planBinder(colorCards, { ...fixed, sheets: 2 }).plan).toBeNull();
  });
});

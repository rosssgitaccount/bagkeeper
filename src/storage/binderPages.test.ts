import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { layoutBinder, sortBinder } from './binderPages';

function item(id: string, name: string, quantity: number, seq: number, usd: string, colors: string[] = [], type = 'Instant', extra: Partial<CachedCard> = {}): SearchItem {
  const card = { id, name, set: 'tst', set_name: 'T', collector_number: '1', rarity: 'rare', colors, color_identity: colors, cmc: 2, type_line: type, prices: { usd }, layout: 'normal', fetchedAt: 0, ...extra } as CachedCard;
  const entry = { id: `e${id}`, scryfallId: id, locationType: 'binder', locationId: 'binder', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0, bagSeq: seq } as Entry;
  return { entry, card, name, nameNorm: name.toLowerCase(), groupKey: id, locationLabel: 'Binder', locSort: 0 };
}

const base = { binderCols: 2, binderRows: 2, binderSort: 'added' as const, binderStackCopies: false, binderSectionPages: true };
const items = [item('c', 'Cyclonic Rift', 1, 2, '38', ['U']), item('a', 'Ancient Tomb', 3, 1, '125', [], 'Land'), item('b', 'Birds of Paradise', 1, 3, '8', ['G'], 'Creature — Bird')];

describe('binder pages', () => {
  it('fills pockets in the order cards went in, one per copy, then starts a new page', () => {
    const pages = layoutBinder(items, base);
    expect(pages.map((p) => p.pockets.map((k) => k.item.name[0]).join(''))).toEqual(['AAAC', 'B']);
  });

  it('can stack copies in one pocket and sort by name or price', () => {
    expect(layoutBinder(items, { ...base, binderStackCopies: true, binderSort: 'name' })[0].pockets.map((p) => [p.item.name[0], p.quantity])).toEqual([
      ['A', 3],
      ['B', 1],
      ['C', 1],
    ]);
    expect(layoutBinder(items, { ...base, binderCols: 3, binderRows: 3, binderStackCopies: true, binderSort: 'price' })[0].pockets.map((p) => p.item.name[0])).toEqual(['A', 'C', 'B']);
  });

  it('sorts by color in WUBRG order, then multicolor, colorless and lands, A–Z in each', () => {
    const cards = [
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
    expect(sortBinder(cards, 'color').map((x) => `${x.section}:${x.item.name}`)).toEqual([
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
    // Each section starts a new page.
    const pages = layoutBinder(cards, { ...base, binderCols: 3, binderRows: 3, binderSort: 'color' });
    expect(pages.map((p) => p.sections.join())).toEqual(['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Lands']);
    // Without new pages per section, they run on.
    expect(layoutBinder(cards, { ...base, binderCols: 3, binderRows: 3, binderSort: 'color', binderSectionPages: false }).map((p) => p.pockets.length)).toEqual([9, 1]);
  });

  it('sorts by card type and by land / nonland', () => {
    expect(sortBinder(items, 'type').map((x) => x.section)).toEqual(['Creatures', 'Instants', 'Lands']);
    expect(sortBinder(items, 'land').map((x) => `${x.section}:${x.item.name[0]}`)).toEqual(['Nonland:B', 'Nonland:C', 'Lands:A']);
  });
});

import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { layoutBinder } from './binderPages';

function item(id: string, name: string, quantity: number, seq: number, usd: string, colors: string[] = []): SearchItem {
  const card = { id, name, set: 'tst', set_name: 'T', collector_number: '1', rarity: 'rare', colors, color_identity: colors, cmc: 0, type_line: 'Instant', prices: { usd }, layout: 'normal', fetchedAt: 0 } as CachedCard;
  const entry = { id: `e${id}`, scryfallId: id, locationType: 'binder', locationId: 'binder', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0, bagSeq: seq } as Entry;
  return { entry, card, name, nameNorm: name.toLowerCase(), groupKey: id, locationLabel: 'Binder', locSort: 0 };
}

const base = { binderCols: 2, binderRows: 2, binderOrder: 'added' as const, binderStackCopies: false };
const items = [item('c', 'Cyclonic Rift', 1, 2, '38', ['U']), item('a', 'Ancient Tomb', 3, 1, '125'), item('b', 'Birds of Paradise', 1, 3, '8', ['G'])];

describe('binder pages', () => {
  it('fills pockets in the order cards went in, one per copy, then starts a new page', () => {
    const pages = layoutBinder(items, base);
    expect(pages.map((p) => p.map((k) => k.item.name[0]).join(''))).toEqual(['AAAC', 'B']);
  });

  it('can stack copies in one pocket and sort by name or price', () => {
    expect(layoutBinder(items, { ...base, binderStackCopies: true, binderOrder: 'name' })[0].map((p) => [p.item.name[0], p.quantity])).toEqual([
      ['A', 3],
      ['B', 1],
      ['C', 1],
    ]);
    expect(layoutBinder(items, { ...base, binderCols: 3, binderRows: 3, binderStackCopies: true, binderOrder: 'price' })[0].map((p) => p.item.name[0])).toEqual(['A', 'C', 'B']);
  });
});

import { describe, expect, it } from 'vitest';
import type { Entry, PullList } from '../db/types';
import type { CollectionIndex } from './engine';
import type { SearchItem } from './matcher';
import { describeScope, isAreaOn, listAreas, scopeIndex, toggleArea, toggleGroup } from './scope';

const item = (id: string, locationType: Entry['locationType'], locationId: string, quantity = 1): SearchItem =>
  ({ entry: { id, scryfallId: id, locationType, locationId, quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [] } as unknown as Entry, name: id, nameNorm: id, groupKey: id, locationLabel: '', locSort: 0 }) as SearchItem;
const list = (id: string, name: string, format?: string): PullList => ({ id, kind: 'deck', name, format } as unknown as PullList);

describe('Search areas', () => {
  const pulls = [list('d1', 'Edgar'), list('d2', 'Atraxa'), list('c1', 'Vintage', 'Cube'), { id: 'p1', kind: 'pull', name: 'Trade' } as unknown as PullList];
  const index = { items: [item('a', 'bag', 'b1', 3), item('b', 'inbox', 'inbox'), item('c', 'binder', 'binder'), item('d', 'out', 'd1'), item('e', 'out', 'd2'), item('f', 'out', 'c1'), item('g', 'out', 'p1')] } as CollectionIndex;
  const areas = listAreas(index, pulls, new Map([['binder', 'Main binder']]));

  it('lists every area with its cards, decks and cubes apart', () => {
    expect(areas.map((a) => `${a.key}=${a.label}×${a.cards}`)).toEqual(['bags=Bags×3', 'inbox=Inbox×1', 'binder:binder=Main binder×1', 'deck:d2=Atraxa×1', 'deck:d1=Edgar×1', 'cube:c1=Vintage×1', 'pulls=Pulled out for pull lists×1']);
  });

  it('leaves out every deck, including later ones, and lets one back in', () => {
    let ex = toggleGroup([], 'deck', areas);
    expect(ex).toEqual(['deck:*']);
    expect(describeScope(ex, areas)).toBe('Everything except decks');
    expect(scopeIndex(index, ex, pulls).items.map((i) => i.entry.id)).toEqual(['a', 'b', 'c', 'f', 'g']);
    expect(isAreaOn('deck:new', ex)).toBe(false);
    ex = toggleArea(ex, 'deck:d1', areas);
    expect(ex).toEqual(['deck:d2']);
    expect(describeScope(ex, areas)).toBe('6 of 7 places');
    ex = toggleGroup(ex, 'deck', areas);
    expect(ex).toEqual([]);
    expect(describeScope(ex, areas)).toBe('Everything');
  });
});

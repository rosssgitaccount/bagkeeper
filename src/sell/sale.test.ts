import { describe, expect, it } from 'vitest';
import type { Entry } from '../db/types';
import { groupDeals, splitPrice } from './sale';

describe('sales', () => {
  it('shares a deal by market value, adding up to the price', () => {
    expect(splitPrice(10, [6, 3, 1])).toEqual([6, 3, 1]);
    const s = splitPrice(10, [1, 1, 1]);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(10, 10);
    expect(s.sort()).toEqual([3.33, 3.33, 3.34]);
    expect(splitPrice(5, [0, 0])).toEqual([2.5, 2.5]);
    expect(splitPrice(7, [2])).toEqual([7]);
  });

  it('groups sold cards into deals, newest first', () => {
    const e = (id: string, deal: string, at: number, price: number, extra: Partial<Entry> = {}): Entry =>
      ({ id, scryfallId: id, locationType: 'sold', locationId: deal, quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0, sale: { at, price, dealTotal: 12, dealCards: 2, market: price + 1, currency: 'USD' }, ...extra }) as Entry;
    const deals = groupDeals([e('a', 'd1', 1, 4, { purchasePrice: 1 }), e('b', 'd1', 1, 8, { purchasePrice: 2 }), e('c', 'd2', 5, 3)]);
    expect(deals.map((d) => d.id)).toEqual(['d2', 'd1']);
    expect(deals[1]).toMatchObject({ total: 12, cards: 2, market: 14, paid: 3 });
    expect(deals[1].stacks.map((s) => s.id)).toEqual(['b', 'a']);
    expect(deals[0].paid).toBeUndefined();
  });
});

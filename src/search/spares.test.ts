import { describe, expect, it } from 'vitest';
import { findSpares } from './spares';

const card = { id: 'c', oracle_id: 'o', name: 'Sol Ring' } as never;
const item = (id: string, locationType: string, quantity: number, price: number, locSort = 0) => ({ entry: { id, scryfallId: 'c', locationType, locationId: 'x', quantity, price }, card, name: 'Sol Ring', locSort, locationLabel: id }) as never;

describe('Spares', () => {
  it('keeps the most valuable free copies, skips deck copies and copies planned for decks', () => {
    const items = [item('deck', 'out', 2, 1), item('cheap', 'bag', 3, 1, 2), item('nice', 'binder', 1, 9, 1)];
    const wishes = [{ id: 'w', scryfallId: 'c' }] as never;
    const coverage = new Map([['w', { covered: 1, short: 0, spares: [], elsewhere: [] }]]);
    const priceOf = (i: { entry: { price: number } }) => i.entry.price;
    const [r] = findSpares(items, wishes, coverage, new Map([['c', card]]), 1, priceOf as never);
    // 4 free copies: 1 for the planned deck, 1 kept (the $9 one), 2 spare (the $1 ones).
    expect(r).toMatchObject({ owned: 6, inDecks: 2, planned: 1, kept: 1, spare: 2, value: 2 });
    expect(r.copies.map((c) => [(c.item as { entry: { id: string } }).entry.id, c.quantity])).toEqual([['cheap', 2]]);
    expect(findSpares(items, wishes, coverage, new Map([['c', card]]), 3, priceOf as never)).toEqual([]);
  });
});

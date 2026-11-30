import { describe, expect, it } from 'vitest';
import { planOverflow } from './overflow';

const stacks = [
  { entryId: 'a', quantity: 3 }, // #1–3
  { entryId: 'b', quantity: 4 }, // #4–7
  { entryId: 'c', quantity: 2 }, // #8–9
];

describe('moving the extra cards out of a full bag', () => {
  it('keeps the front cards and splits the stack at the cut', () => {
    const { moves, moving } = planOverflow(stacks, 5, [], 'inbox');
    expect(moving).toBe(4);
    expect(moves).toEqual([
      { entryId: 'b', quantity: 2, destType: 'inbox', destId: 'inbox' },
      { entryId: 'c', quantity: 2, destType: 'inbox', destId: 'inbox' },
    ]);
  });

  it('fills the following bags in order, then the Inbox, and says which card numbers go where', () => {
    const { moves, steps } = planOverflow(stacks, 3, [{ id: 'next1', free: 2 }, { id: 'next2', free: 3 }], 'next');
    expect(moves).toEqual([
      { entryId: 'b', quantity: 2, destType: 'bag', destId: 'next1' },
      { entryId: 'b', quantity: 2, destType: 'bag', destId: 'next2' },
      { entryId: 'c', quantity: 1, destType: 'bag', destId: 'next2' },
      { entryId: 'c', quantity: 1, destType: 'inbox', destId: 'inbox' },
    ]);
    expect(steps).toEqual([
      { destType: 'bag', destId: 'next1', fromPos: 4, toPos: 5 },
      { destType: 'bag', destId: 'next2', fromPos: 6, toPos: 8 },
      { destType: 'inbox', destId: 'inbox', fromPos: 9, toPos: 9 },
    ]);
  });

  it('moves nothing when everything fits', () => {
    expect(planOverflow(stacks, 9, [], 'next').moves).toEqual([]);
  });
});

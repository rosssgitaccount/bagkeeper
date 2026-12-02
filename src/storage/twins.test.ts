import { describe, expect, it } from 'vitest';
import type { CachedCard } from '../db/types';
import { describeTwinPull, sameNameKey, splitForTwins, twinKey, type TwinHome } from './twins';

const card = (id: string, name: string) => ({ id, name }) as CachedCard;
const sol = card('sol', 'Sol Ring');
const opt = card('opt', 'Opt');
const bolt = card('bolt', 'Lightning Bolt');

describe('cards joining their twins', () => {
  it('pulls copies out to bags that hold the same card and have room; the rest stay in the stack', () => {
    const homes = new Map<string, TwinHome[]>([
      [twinKey('sol', 'nonfoil', 'en'), [{ bagId: 'b1', label: 'B1-R1-01', free: 5 }]],
      // Only room for one Opt.
      [twinKey('opt', 'nonfoil', 'en'), [{ bagId: 'b2', label: 'B1-R1-02', free: 1 }]],
    ]);
    const rows = [
      { quantity: 2, card: bolt, finish: 'nonfoil' as const, language: 'en' },
      { quantity: 1, card: sol, finish: 'nonfoil' as const, language: 'en' },
      { quantity: 3, card: opt, finish: 'nonfoil' as const, language: 'en' },
      // A foil Sol Ring isn't an identical copy.
      { quantity: 1, card: sol, finish: 'foil' as const, language: 'en' },
    ];
    const r = splitForTwins(rows, homes);
    expect(r.rest).toEqual([2, 0, 2, 1]);
    expect(r.picks.map((p) => [p.name, p.from, p.to, p.label])).toEqual([
      ['Sol Ring', 3, 3, 'B1-R1-01'],
      ['Opt', 4, 4, 'B1-R1-02'],
    ]);
    expect(r.used).toEqual(new Map([['b1', 1], ['b2', 1]]));
    expect(describeTwinPull(r.picks)).toBe('Pull 2 cards out of the stack to go next to the same card in a bag: #3 Sol Ring → B1-R1-01, #4 Opt → B1-R1-02');
  });

  it('spreads over several bags holding the card, and shares a bag\'s room between rows', () => {
    const homes = new Map<string, TwinHome[]>([[twinKey('sol', 'nonfoil', 'en'), [{ bagId: 'a', label: 'A', free: 1 }, { bagId: 'b', label: 'B', free: 1 }]]]);
    const r = splitForTwins(
      [
        { quantity: 1, card: sol, finish: 'nonfoil', language: 'en' },
        { quantity: 2, card: sol, finish: 'nonfoil', language: 'en' },
      ],
      homes,
    );
    expect(r.rest).toEqual([0, 1]);
    expect(r.picks.map((p) => [p.from, p.to, p.label])).toEqual([
      [1, 1, 'A'],
      [2, 2, 'B'],
    ]);
  });
});

describe('cards joining the same card in another printing', () => {
  it('goes next to an exact copy first, else next to another printing of the card', () => {
    const solA = { id: 'sol-a', name: 'Sol Ring', oracle_id: 'o-sol' } as CachedCard;
    const solB = { id: 'sol-b', name: 'Sol Ring', oracle_id: 'o-sol' } as CachedCard;
    const homes = new Map<string, TwinHome[]>([
      [sameNameKey(solA), [{ bagId: 'other-printing', label: 'B1-R2-01', free: 3 }]],
      [twinKey('sol-b', 'nonfoil', 'en'), [{ bagId: 'exact', label: 'B1-R1-01', free: 1 }]],
    ]);
    const r = splitForTwins(
      [
        { quantity: 1, card: solA, finish: 'nonfoil', language: 'en' },
        { quantity: 2, card: solB, finish: 'nonfoil', language: 'en' },
      ],
      homes,
    );
    // Sol Ring A has no exact copy: next to the other printing. Sol Ring B: exact copy first (room for 1), then the other printing.
    expect(r.picks.map((p) => [p.from, p.to, p.label])).toEqual([
      [1, 1, 'B1-R2-01'],
      [2, 2, 'B1-R1-01'],
      [3, 3, 'B1-R2-01'],
    ]);
    expect(r.rest).toEqual([0, 0]);
  });
});

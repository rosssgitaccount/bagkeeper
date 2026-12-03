import { describe, expect, it } from 'vitest';
import { botPick, cubeOrder, finishDraft, fitPackSize, makePick, poolColors, samplePack, startDraft, type DraftCard } from './draft';

/** A tiny repeatable random number generator. */
function rng(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const COLORS = ['W', 'U', 'B', 'R', 'G'];
const cube: DraftCard[] = Array.from({ length: 360 }, (_, i) => ({
  key: `k${i}`,
  scryfallId: `c${i}`,
  name: `Card ${i}`,
  colors: i % 6 === 5 ? [] : [COLORS[i % 6]],
  typeLine: i % 6 === 5 ? 'Land' : 'Creature',
  cmc: i % 7,
  price: (i % 10) / 2,
}));

describe('cube draft', () => {
  it('deals packs, passes them and ends with every card drafted', () => {
    let s = startDraft(cube, { seats: 8, packs: 3, packSize: 15, botMode: 'smart' }, rng());
    expect(s.holding).toHaveLength(8);
    expect(s.holding.every((p) => p.length === 15)).toBe(true);
    const firstPack = s.holding[0].map((c) => c.key);
    s = makePick(s, 0, rng(2));
    expect(s.pools[0][0].key).toBe(firstPack[0]);
    // Round 1 passes left: you now hold the pack the seat on your right (seat 7) opened, minus its pick.
    expect(s.holding[0]).toHaveLength(14);
    expect(s.holding[0].some((c) => firstPack.includes(c.key))).toBe(false);
    const r = rng(3);
    while (!s.done) s = makePick(s, 0, r);
    expect(s.pools.every((p) => p.length === 45)).toBe(true);
    expect(new Set(s.pools.flat().map((c) => c.key)).size).toBe(360);
  });

  it('shrinks packs to fit a small cube', () => {
    expect(fitPackSize(90, 8, 3, 15)).toBe(3);
    expect(startDraft(cube.slice(0, 90), { seats: 2, packs: 3, packSize: 15, botMode: 'random' }, rng()).options.packSize).toBe(15);
    expect(samplePack(cube, 15, rng())).toHaveLength(15);
  });

  it('computer players stay in their colors, and "draft it for me" can force yours', () => {
    const pack = [cube[0], cube[1], cube[3]]; // W, U, R
    const bluePool = [cube[1], cube[7], cube[13]];
    expect(poolColors(bluePool)).toEqual(['U']);
    expect(pack[botPick(pack, bluePool, 'smart', rng())].colors).toEqual(['U']);
    const s = finishDraft(startDraft(cube, { seats: 4, packs: 3, packSize: 15, botMode: 'smart', autoYou: true, forceColors: ['R', 'G'] }, rng(5)), rng(6));
    expect(s.done).toBe(true);
    const off = s.pools[0].filter((c) => c.colors.some((col) => !['R', 'G'].includes(col)));
    expect(off.length).toBeLessThan(s.pools[0].length / 4);
  });

  it('lists cards in cube order (color sections, then mana value)', () => {
    expect(cubeOrder([cube[5], cube[3], cube[0], cube[6]]).map((c) => c.name)).toEqual(['Card 0', 'Card 6', 'Card 3', 'Card 5']);
  });
});

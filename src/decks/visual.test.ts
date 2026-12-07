import { describe, expect, it } from 'vitest';
import type { CachedCard } from '../db/types';
import { groupCards, library, shuffle } from './visual';

function card(name: string, cmc: number, type: string, colors: string[] = []): { name: string; card: CachedCard; quantity: number } {
  return { name, quantity: 1, card: { id: name, name, set: 'tst', set_name: 'Test', collector_number: '1', rarity: 'common', colors, color_identity: colors, cmc, type_line: type, prices: {}, layout: 'normal', fetchedAt: 0 } };
}

const deck = [
  card('Niv-Mizzet, Parun', 6, 'Legendary Creature — Dragon Wizard', ['U', 'R']),
  card('Lightning Bolt', 1, 'Instant', ['R']),
  card('Opt', 1, 'Instant', ['U']),
  card('Counterspell', 2, 'Instant', ['U']),
  card('Expropriate', 9, 'Sorcery', ['U']),
  card('Sol Ring', 1, 'Artifact'),
  card('Steam Vents', 0, 'Land — Island Mountain'),
  card('Island', 0, 'Basic Land — Island'),
];
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const titles = (g: { title: string; items: { name: string }[] }[]) => g.map((x) => [x.title, x.items.map((i) => i.name)]);

describe('deck picture groups', () => {
  it('stacks by mana value with the commander first, lands on their own and 7+ together', () => {
    expect(titles(groupCards(deck, 'mv', ['Niv-Mizzet, Parun'], byName))).toEqual([
      ['Commander', ['Niv-Mizzet, Parun']],
      ['1 mana', ['Lightning Bolt', 'Opt', 'Sol Ring']],
      ['2 mana', ['Counterspell']],
      ['7+ mana', ['Expropriate']],
      ['Lands', ['Island', 'Steam Vents']],
    ]);
  });

  it('groups by type or color', () => {
    expect(titles(groupCards(deck, 'type', [], byName)).map((g) => g[0])).toEqual(['Creatures', 'Instants', 'Sorceries', 'Artifacts', 'Lands']);
    expect(titles(groupCards(deck, 'color', [], byName))).toEqual([
      ['Blue', ['Counterspell', 'Expropriate', 'Opt']],
      ['Red', ['Lightning Bolt']],
      ['Multicolor', ['Niv-Mizzet, Parun']],
      ['Colorless', ['Sol Ring']],
      ['Lands', ['Island', 'Steam Vents']],
    ]);
  });
});

describe('sample hands', () => {
  it('builds a library with one entry per copy, leaving the commander out', () => {
    const lib = library([...deck, { ...card('Mountain', 0, 'Basic Land — Mountain'), quantity: 3 }], ['Niv-Mizzet, Parun']);
    expect(lib).toHaveLength(10);
    expect(lib.filter((c) => c.name === 'Mountain')).toHaveLength(3);
    expect(lib.some((c) => c.name === 'Niv-Mizzet, Parun')).toBe(false);
  });

  it('shuffles a copy, keeping every card', () => {
    const list = [1, 2, 3, 4, 5, 6, 7, 8];
    let seed = 1;
    const out = shuffle(list, () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
    expect(out).not.toBe(list);
    expect([...out].sort()).toEqual(list);
    expect(list).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

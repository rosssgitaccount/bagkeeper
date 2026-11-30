import { describe, expect, it } from 'vitest';
import { commanderSlug, parseCommanderPage, upgradeScore } from './edhrec';

describe('EDHREC commander pages', () => {
  it('reads every recommended card once, with inclusion and synergy', () => {
    const cards = parseCommanderPage({
      container: {
        json_dict: {
          cardlists: [
            { header: 'High Synergy Cards', cardviews: [{ name: 'Bloodline Keeper', synergy: 0.4, num_decks: 600, potential_decks: 1000 }] },
            { header: 'Creatures', cardviews: [{ name: 'Bloodline Keeper', synergy: 0.4, num_decks: 600, potential_decks: 1000 }, { name: 'Sol Ring', synergy: -0.05, num_decks: 900, potential_decks: 1000 }] },
          ],
        },
      },
    });
    expect(cards).toEqual([
      { name: 'Bloodline Keeper', category: 'High Synergy Cards', inclusion: 0.6, synergy: 0.4, decks: 600 },
      { name: 'Sol Ring', category: 'Creatures', inclusion: 0.9, synergy: -0.05, decks: 900 },
    ]);
    // A high-synergy card ranks above a staple played slightly more often.
    expect(upgradeScore(cards[0])).toBeGreaterThan(upgradeScore(cards[1]));
  });

  it('makes page names for one commander or a partner pair', () => {
    expect(commanderSlug(['Edgar Markov'])).toBe('edgar-markov');
    expect(commanderSlug(['Tymna the Weaver', "Kraum, Ludevic's Opus"])).toBe('kraum-ludevics-opus-tymna-the-weaver');
  });
});

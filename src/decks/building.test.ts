import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry, PullList } from '../db/types';
import { elsewhereText, planCoverage } from './building';

const harbor: CachedCard = { id: 'hh-dom', oracle_id: 'o-hh', name: 'Hinterland Harbor', set: 'dom', set_name: 'Dominaria', collector_number: '240', rarity: 'rare', colors: [], color_identity: ['U', 'G'], cmc: 0, type_line: 'Land', prices: {}, layout: 'normal', fetchedAt: 0 };
const harborIsd: CachedCard = { ...harbor, id: 'hh-isd', set: 'isd', collector_number: '241' };
const cards = new Map([harbor, harborIsd].map((c) => [c.id, c]));

let n = 0;
function entry(scryfallId: string, locationType: Entry['locationType'], locationId: string, extra: Partial<Entry> = {}): Entry {
  return { id: `e${++n}`, scryfallId, locationType, locationId, quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: n, updatedAt: n, ...extra };
}
const deck = (id: string, createdAt: number): PullList => ({ id, kind: 'deck', name: id === 'old' ? 'Simic Ramp' : id === 'built' ? 'Built Deck' : 'New Deck', createdAt, updatedAt: createdAt, decklist: '', exactPrinting: false, ignoreBasics: false, lines: [], picks: [], missing: [], status: 'active' }) as PullList;
const names = (id: string) => deck(id, 0).name;

describe('planned cards you own', () => {
  it('counts a foil copy of another printing', () => {
    const plan = entry('hh-isd', 'wish', 'new');
    const cov = planCoverage([plan], [entry('hh-dom', 'bag', 'b1', { finish: 'foil' })], cards, [deck('new', 2)]);
    expect(cov.get(plan.id)).toMatchObject({ covered: 1, short: 0 });
  });

  it("says where your copy is when it isn't to spare", () => {
    const older = entry('hh-dom', 'wish', 'old');
    const newer = entry('hh-isd', 'wish', 'new');
    const owned = [entry('hh-dom', 'bag', 'b1', { finish: 'foil' }), entry('hh-dom', 'out', 'built')];
    const cov = planCoverage([newer, older], owned, cards, [deck('old', 1), deck('new', 2), deck('built', 0)]);
    expect(cov.get(older.id)).toMatchObject({ covered: 1, short: 0, elsewhere: [] });
    expect(cov.get(newer.id)).toMatchObject({ covered: 0, short: 1 });
    expect(elsewhereText(cov.get(newer.id), 'new', names)).toBe('planned for Simic Ramp; in Built Deck');
  });
});

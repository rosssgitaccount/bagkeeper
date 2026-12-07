import { describe, expect, it } from 'vitest';
import { cubeCobraId } from './cube';
import type { CachedCard, Entry } from '../db/types';
import { costToFinish, decksWithCard, ownedByName, scoreDeck } from './owned';
import { deckToText, edhrecSlug, parseEdhrecAverage, type PopularDeck } from './popular';

function card(id: string, name: string): CachedCard {
  return { id, name, set: 'tst', set_name: 'Test', collector_number: '1', rarity: 'common', colors: [], color_identity: [], cmc: 0, type_line: 'Instant', prices: {}, layout: 'normal', fetchedAt: 0 };
}

function entry(id: string, scryfallId: string, quantity: number, locationType: Entry['locationType'] = 'bag', locationId = 'bag1'): Entry {
  return { id, scryfallId, locationType, locationId, quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0 };
}

const cards = new Map([
  ['a', card('a', 'Lightning Bolt')],
  ['a2', card('a2', 'Lightning Bolt')],
  ['b', card('b', 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki')],
  ['c', card('c', 'Counterspell')],
  ['m', card('m', 'Mountain')],
]);
const place = (e: Entry) => ({ label: e.locationId, to: `/bag/${e.locationId}`, sort: e.locationId === 'bag1' ? 1 : 2 });

describe('deck ownership', () => {
  const owned = ownedByName(
    [entry('1', 'a', 2), entry('2', 'a2', 1, 'bag', 'bag2'), entry('3', 'b', 1), entry('4', 'c', 3, 'out', 'pull1'), entry('5', 'm', 20)],
    cards,
    place,
  );

  it('adds up copies by name across printings and bags, skipping cards that are out', () => {
    expect(owned.get('lightning bolt')?.quantity).toBe(3);
    expect(owned.get('lightning bolt')?.places.map((p) => [p.label, p.quantity])).toEqual([
      ['bag1', 2],
      ['bag2', 1],
    ]);
    expect(owned.get('fable of the mirror breaker')?.quantity).toBe(1);
    expect(owned.has('counterspell')).toBe(false);
  });

  const deck: PopularDeck = {
    id: 'x',
    name: 'Red',
    url: '',
    main: [
      [4, 'Lightning Bolt'],
      [2, 'Fable of the Mirror-Breaker'],
      [18, 'Mountain'],
    ],
    side: [
      [1, 'Lightning Bolt'],
      [2, 'Counterspell'],
    ],
  };

  it('counts owned copies, leaving basics out', () => {
    const s = scoreDeck(deck, owned, { sideboard: false, basics: false });
    expect([s.have, s.total, s.missing]).toEqual([4, 6, 2]);
    expect(s.lines.find((l) => l.name === 'Mountain')).toMatchObject({ basic: true, counted: false, owned: 18 });
  });

  it('lists the sideboard but counts it only when asked, sharing copies with the main deck', () => {
    const off = scoreDeck(deck, owned, { sideboard: false, basics: false });
    expect(off.lines.filter((l) => l.board === 'side')).toHaveLength(2);
    const on = scoreDeck(deck, owned, { sideboard: true, basics: false });
    expect([on.have, on.total]).toEqual([4, 9]);
    // All 3 Bolts went to the main deck's 4.
    expect(on.lines.find((l) => l.board === 'side' && l.name === 'Lightning Bolt')?.owned).toBe(0);
  });

  it('prices the missing copies of counted cards, noting the ones without a price', () => {
    const prices = { 'Lightning Bolt': 1, 'Fable of the Mirror-Breaker': 20, Mountain: 0.1 };
    // Main deck: 1 Bolt + 1 Fable missing; basics aren't counted.
    expect(costToFinish(scoreDeck(deck, owned, { sideboard: false, basics: false }), prices)).toEqual({ cost: 21, unpriced: 0 });
    // With the sideboard: 1 more Bolt and 2 Counterspells with no price.
    expect(costToFinish(scoreDeck(deck, owned, { sideboard: true, basics: false }), prices)).toEqual({ cost: 22, unpriced: 2 });
    expect(costToFinish(scoreDeck(deck, owned, { sideboard: false, basics: false }), undefined)).toEqual({ cost: 0, unpriced: 2 });
  });

  it('finds decks that play a card', () => {
    const found = decksWithCard('lightning bolt', [{ format: 'modern', formatName: 'Modern', deck }]);
    expect(found.map((f) => f.quantity)).toEqual([5]);
  });
});

describe('deck data', () => {
  it('makes EDHREC page names', () => {
    expect(edhrecSlug("Atraxa, Praetors' Voice")).toBe('atraxa-praetors-voice');
    expect(edhrecSlug("Y'shtola, Night's Blessed")).toBe('yshtola-nights-blessed');
    expect(edhrecSlug('Esika, God of the Tree // The Prismatic Bridge')).toBe('esika-god-of-the-tree');
    expect(edhrecSlug('Lim-Dûl the Necromancer')).toBe('lim-dul-the-necromancer');
  });

  it('reads an EDHREC average deck', () => {
    const d = parseEdhrecAverage('atraxa-praetors-voice', {
      deck: { commander: ["Atraxa, Praetors' Voice"], cards: { Land: [['Forest', 4]], Artifact: [['Sol Ring', 1]] } },
      container: { json_dict: { card: { num_decks: 1234 } } },
    });
    expect(d).toMatchObject({ name: "Atraxa, Praetors' Voice", count: 1234, main: [[4, 'Forest'], [1, 'Sol Ring']] });
  });

  it('writes a decklist for pull lists', () => {
    expect(deckToText({ commander: ['Edgar Markov'], main: [[1, 'Sol Ring']], side: [[2, 'Duress']] })).toBe('Commander\n1 Edgar Markov\n\nDeck\n1 Sol Ring\n\nSideboard\n2 Duress');
    expect(deckToText({ main: [[1, 'Sol Ring']], side: [[2, 'Duress']] }, { sideboard: false })).toBe('Deck\n1 Sol Ring');
  });
});

describe('CubeCobra links', () => {
  it('reads the cube ID from a link or a bare ID', () => {
    expect(cubeCobraId('https://cubecobra.com/cube/list/vintage')).toBe('vintage');
    expect(cubeCobraId('cubecobra.com/cube/overview/abc-123')).toBe('abc-123');
    expect(cubeCobraId('  my_cube ')).toBe('my_cube');
    expect(cubeCobraId('1 Sol Ring')).toBeNull();
  });
});

describe('Use my copies', () => {
  it('takes the cheapest spare copies from the chosen places, your pick first, never more than you have', async () => {
    const { copyChoices, pickCopies } = await import('./useCopies');
    const card = (id: string, usd: string, foil?: string) => ({ id, oracle_id: 'o-bolt', name: 'Lightning Bolt', set: id, set_name: id, collector_number: '1', prices: { usd, usd_foil: foil } }) as never;
    const cards = new Map([['m10', card('m10', '2.00', '9.00')], ['2x2', card('2x2', '0.50')]]);
    const e = (id: string, scryfallId: string, locationType: string, quantity = 1, finish = 'nonfoil') => ({ id, scryfallId, locationType, locationId: 'x', quantity, finish, language: 'en' }) as never;
    const wish = { id: 'w', scryfallId: 'm10', finish: 'nonfoil', quantity: 2, locationType: 'wish', locationId: 'cube' } as never;
    const spares = [e('a', 'm10', 'bag'), e('b', '2x2', 'bag', 3), e('c', 'm10', 'binder', 1, 'foil')];
    const coverage = new Map([['w', { covered: 2, short: 0, spares }]]);
    const cheap = copyChoices([wish], coverage as never, cards as never, 'cube', ['bag', 'inbox', 'binder'], 'cheapest');
    expect(cheap[0].candidates.map((x) => (x as { id: string }).id)).toEqual(['b', 'a', 'c']);
    expect(pickCopies(cheap)).toEqual([{ entryId: 'b', quantity: 2 }]);
    const listed = copyChoices([wish], coverage as never, cards as never, 'cube', ['bag', 'inbox', 'binder'], 'listed');
    expect(pickCopies(listed)).toEqual([{ entryId: 'a', quantity: 1 }, { entryId: 'b', quantity: 1 }]);
    expect(pickCopies(cheap, new Map([['w', 'c']]))).toEqual([{ entryId: 'c', quantity: 1 }, { entryId: 'b', quantity: 1 }]);
    const noBinder = copyChoices([wish], coverage as never, cards as never, 'cube', ['bag'], 'nicest');
    expect(noBinder[0].candidates.map((x) => (x as { id: string }).id)).toEqual(['a', 'b']);
  });
});

describe('Deck builder search', () => {
  it('a card planned as any printing takes the cheapest copy under "the printing you planned"', async () => {
    const { copyChoices, pickCopies } = await import('./useCopies');
    const card = (id: string, usd: string) => ({ id, oracle_id: 'o-bolt', name: 'Lightning Bolt', set: id, set_name: id, collector_number: '1', prices: { usd } }) as never;
    const cards = new Map([['m10', card('m10', '2.00')], ['2x2', card('2x2', '0.50')]]);
    const e = (id: string, scryfallId: string) => ({ id, scryfallId, locationType: 'bag', locationId: 'x', quantity: 1, finish: 'nonfoil', language: 'en' }) as never;
    const wish = { id: 'w', scryfallId: 'm10', finish: 'nonfoil', quantity: 1, locationType: 'wish', locationId: 'deck', anyPrinting: true } as never;
    const coverage = new Map([['w', { covered: 1, short: 0, spares: [e('a', 'm10'), e('b', '2x2')] }]]);
    expect(pickCopies(copyChoices([wish], coverage as never, cards as never, 'deck', ['bag'], 'listed'))).toEqual([{ entryId: 'b', quantity: 1 }]);
  });

  it('reads a count in front of the name', async () => {
    const { splitQuantity } = await import('../features/mydecks/AddCardsBox');
    expect(splitQuantity('4 Lightning Bolt')).toEqual({ quantity: 4, name: 'Lightning Bolt' });
    expect(splitQuantity('2x Duress')).toEqual({ quantity: 2, name: 'Duress' });
    expect(splitQuantity('Sol Ring')).toEqual({ quantity: 1, name: 'Sol Ring' });
    expect(splitQuantity('1996 World Champion')).toEqual({ quantity: 1, name: '1996 World Champion' });
  });
});

describe('Deck stats', () => {
  it('counts against the format, draws the curve, and flags Commander problems', async () => {
    const { deckStats } = await import('./stats');
    const c = (name: string, cmc: number, type: string, colors: string[], extra: object = {}) => ({ id: name, name, cmc, type_line: type, colors, color_identity: colors, ...extra }) as never;
    const rows = [
      { card: c('Atraxa, Praetors\' Voice', 4, 'Legendary Creature — Phyrexian Angel Horror', ['W', 'U', 'B', 'G']), quantity: 1, planned: false },
      { card: c('Sol Ring', 1, 'Artifact', []), quantity: 2, planned: true },
      { card: c('Lightning Bolt', 1, 'Instant', ['R']), quantity: 1, planned: true },
      { card: c('Forest', 0, 'Basic Land — Forest', []), quantity: 10, planned: false },
      { card: c('Relentless Rats', 3, 'Creature — Rat', ['B'], { oracle_text: 'A deck can have any number of cards named Relentless Rats.' }), quantity: 5, planned: false },
      { card: c('Mana Crypt', 0, 'Artifact', [], { legalities: { commander: 'banned' } }), quantity: 1, planned: true },
    ];
    const s = deckStats(rows, 'Commander', ["Atraxa, Praetors' Voice"]);
    expect(s.total).toBe(20);
    expect(s.planned).toBe(4);
    expect(s.target).toBe(100);
    expect(s.lands).toBe(10);
    expect(s.curve[1]).toEqual([0, 3]);
    expect(s.curve[3]).toEqual([5, 0]);
    expect(s.colors.R).toBe(1);
    expect(s.colors.M).toBe(1);
    expect(s.warnings.join(' ')).toContain('2 Sol Ring');
    expect(s.warnings.join(' ')).not.toContain('Forest');
    expect(s.warnings.join(' ')).not.toContain('Relentless Rats');
    expect(s.warnings.join(' ')).toContain("Outside Atraxa, Praetors' Voice's colors: Lightning Bolt");
    expect(s.warnings.join(' ')).toContain('Not legal in Commander: Mana Crypt');
    expect(deckStats(rows, 'Casual').warnings).toEqual([]);
  });
});

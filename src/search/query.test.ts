import { describe, expect, it } from 'vitest';
import { astToString, parseQuery, scryTerms } from './query';
import { termLevel, type ScryTermResult } from './scryfallTerms';
import { buildIndex, search, type CollectionData } from './engine';
import type { Bag, Box, CachedCard, Entry } from '../db/types';
import { EMPTY_FILTERS } from '../db/types';
import { advancedQuery, combineQuery, EMPTY_ADVANCED, subtypesOf, type AdvancedFilters } from './advanced';

function card(id: string, name: string, extra: Partial<CachedCard>): CachedCard {
  return {
    id,
    oracle_id: `o-${id}`,
    name,
    set: 'tst',
    set_name: 'Test Set',
    collector_number: '1',
    rarity: 'common',
    colors: [],
    color_identity: [],
    cmc: 0,
    type_line: '',
    prices: {},
    layout: 'normal',
    fetchedAt: 0,
    ...extra,
  };
}

const CARDS: CachedCard[] = [
  card('bolt', 'Lightning Bolt', { colors: ['R'], color_identity: ['R'], cmc: 1, type_line: 'Instant', oracle_text: 'Lightning Bolt deals 3 damage to any target.', rarity: 'uncommon', set: 'msc', prices: { usd: '0.64', eur: '0.50' } }),
  card('shock', 'Shock', { colors: ['R'], color_identity: ['R'], cmc: 1, type_line: 'Instant', oracle_text: 'Shock deals 2 damage to any target.', set: 'msc', prices: { usd: '0.27' } }),
  card('helix', 'Lightning Helix', { colors: ['R', 'W'], color_identity: ['R', 'W'], cmc: 2, type_line: 'Instant', oracle_text: 'Lightning Helix deals 3 damage to any target and you gain 3 life.', prices: { usd: '0.40' } }),
  card('fable', 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', { colors: ['R'], color_identity: ['R'], cmc: 3, type_line: 'Enchantment — Saga // Enchantment Creature — Goblin Shaman', layout: 'transform', rarity: 'rare', set: 'neo', prices: { usd: '20.00', usd_foil: '30.00' } }),
  card('ragavan', 'Ragavan, Nimble Pilferer', { colors: ['R'], color_identity: ['R'], cmc: 1, type_line: 'Legendary Creature — Monkey Pirate', rarity: 'mythic', set: 'mh2', prices: { usd: '39.13' } }),
  card('study', 'Rhystic Study', { colors: ['U'], color_identity: ['U'], cmc: 3, type_line: 'Enchantment', oracle_text: 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.', rarity: 'rare', prices: { usd: '68.19' } }),
  card('sol', 'Sol Ring', { colors: [], color_identity: [], cmc: 1, type_line: 'Artifact', oracle_text: '{T}: Add {C}{C}.', rarity: 'uncommon', prices: { usd: '1.29' } }),
  card('lim', 'Lim-Dûl the Necromancer', { colors: ['B'], color_identity: ['B'], cmc: 7, type_line: 'Legendary Creature — Human Wizard', rarity: 'rare', prices: { usd: '2.00' } }),
  card('zur', 'Zur the Enchanter', { colors: ['W', 'U', 'B'], color_identity: ['W', 'U', 'B'], cmc: 4, type_line: 'Legendary Creature — Human Wizard', rarity: 'rare', prices: {} }),
  card('forest', 'Forest', { colors: [], color_identity: ['G'], cmc: 0, type_line: 'Basic Land — Forest', prices: { usd: '0.05' } }),
];

const BOXES: Box[] = [
  { id: 'box1', number: 1, name: 'Box 1', type: 'monster3200', rows: 4, createdAt: 0, updatedAt: 0 },
  { id: 'box2', number: 2, name: 'Box 2', type: 'monster3200', rows: 4, createdAt: 0, updatedAt: 0 },
];
const BAGS: Bag[] = [
  { id: 'bagA', boxId: 'box1', row: 2, position: 7, status: 'open', createdAt: 0, updatedAt: 0 },
  { id: 'bagB', boxId: 'box2', row: 1, position: 3, status: 'open', createdAt: 0, updatedAt: 0 },
];

let n = 0;
function entry(scryfallId: string, quantity: number, extra: Partial<Entry> = {}): Entry {
  n++;
  return { id: `e${n}`, scryfallId, locationType: 'bag', locationId: 'bagA', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: n, updatedAt: n, ...extra };
}

const ENTRIES: Entry[] = [
  entry('bolt', 3),
  entry('bolt', 1, { locationId: 'bagB', finish: 'foil' }),
  entry('shock', 4, { tags: ['trade'] }),
  entry('helix', 1, { locationId: 'bagB' }),
  entry('fable', 1, { finish: 'etched', language: 'ja' }),
  entry('ragavan', 1, { condition: 'LP', locationId: 'bagB' }),
  entry('study', 1, { tags: ['trade', 'staple'] }),
  entry('sol', 2, { locationType: 'inbox', locationId: 'inbox' }),
  entry('lim', 1, { condition: 'HP' }),
  entry('zur', 1),
  entry('forest', 10),
];

const data: CollectionData = { entries: ENTRIES, cards: new Map(CARDS.map((c) => [c.id, c])), bags: BAGS, boxes: BOXES, pullLists: [], labelFormat: 'B{box}-R{row}-{pos2}' };
const index = buildIndex(data);
const names = (q: string) => search(index, q, EMPTY_FILTERS, 'name').groups.map((g) => g.name);
const errs = (q: string) => search(index, q, EMPTY_FILTERS, 'name').errors;

describe('query parser', () => {
  it('parses terms, negation, or, quotes and parentheses', () => {
    expect(astToString(parseQuery('c:r t:instant cmc<=2').ast)).toBe('(c:r AND t:instant AND cmc<=2)');
    expect(astToString(parseQuery('t:"legendary creature"').ast)).toBe('t:legendary creature');
    expect(astToString(parseQuery('-t:land').ast)).toBe('-t:land');
    expect(astToString(parseQuery('c:r or c:u').ast)).toBe('(c:r OR c:u)');
    expect(astToString(parseQuery('(c:r or c:u) t:instant').ast)).toBe('((c:r OR c:u) AND t:instant)');
    expect(astToString(parseQuery('lightning bolt').ast)).toBe('(name("lightning") AND name("bolt"))');
    expect(astToString(parseQuery('bag:B1-R2-07').ast)).toBe('bag:B1-R2-07');
    expect(astToString(parseQuery('!"Lightning Bolt"').ast)).toBe('!"Lightning Bolt"');
  });

  it('hands filters it doesn\'t know to Scryfall (tags, art, power, unknown is: values, …)', () => {
    expect(parseQuery('foo:bar').errors).toEqual([]);
    // Filters Scryfall also understands (t:creature) go along with each lookup to narrow it.
    expect(scryTerms(parseQuery('otag:ramp t:creature -is:hires artist:"rebecca guay" pow>=4 is:foil').ast)).toEqual(['otag:ramp artist:"rebecca guay" pow>=4 t:creature', 'is:hires']);
    expect(scryTerms(parseQuery('otag:removal c:b -t:creature bag:B1*').ast)).toEqual(['otag:removal c:b -t:creature']);
    expect(scryTerms(parseQuery('otag:ramp or c:g').ast)).toEqual(['otag:ramp']);
    expect(astToString(parseQuery('-otag:removal').ast)).toBe('-scryfall(otag:removal)');
    expect(astToString(parseQuery('not:hires').ast)).toBe('-scryfall(is:hires)');
  });
});

describe('query matching', () => {
  it('bare words match names (case-, diacritic-insensitive, with typos)', () => {
    expect(names('bolt')).toEqual(['Lightning Bolt']);
    expect(names('LIGHTNING')).toEqual(['Lightning Bolt', 'Lightning Helix']);
    expect(names('lim-dul')).toEqual(['Lim-Dûl the Necromancer']);
    expect(names('lightnig bolt')).toEqual(['Lightning Bolt']);
    expect(names('ragavn')).toEqual(['Ragavan, Nimble Pilferer']);
    expect(names('fable mirror')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki']);
  });

  it('c: colors (superset), exact, count and colorless/multicolor', () => {
    expect(names('c:r')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Lightning Bolt', 'Lightning Helix', 'Ragavan, Nimble Pilferer', 'Shock']);
    expect(names('c:wu')).toEqual(['Zur the Enchanter']);
    expect(names('c=r t:instant')).toEqual(['Lightning Bolt', 'Shock']);
    expect(names('c>=2')).toEqual(['Lightning Helix', 'Zur the Enchanter']);
    expect(names('c:c')).toEqual(['Forest', 'Sol Ring']);
    expect(names('c:m')).toEqual(['Lightning Helix', 'Zur the Enchanter']);
    expect(names('c:boros')).toEqual(['Lightning Helix']);
  });

  it('id: color identity (subset)', () => {
    expect(names('id:r')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Lightning Bolt', 'Ragavan, Nimble Pilferer', 'Shock', 'Sol Ring']);
    expect(names('id:esper t:legendary')).toEqual(['Lim-Dûl the Necromancer', 'Zur the Enchanter']);
    expect(names('id>=2')).toEqual(['Lightning Helix', 'Zur the Enchanter']);
  });

  it('t: type, including quoted multi-word and DFC faces', () => {
    expect(names('t:instant')).toEqual(['Lightning Bolt', 'Lightning Helix', 'Shock']);
    expect(names('t:"legendary creature"')).toEqual(['Lim-Dûl the Necromancer', 'Ragavan, Nimble Pilferer', 'Zur the Enchanter']);
    expect(names('t:goblin')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki']);
  });

  it('o: oracle text', () => {
    expect(names('o:"draw a card"')).toEqual(['Rhystic Study']);
    expect(names('o:"3 damage"')).toEqual(['Lightning Bolt', 'Lightning Helix']);
    expect(names('o:"~ deals 2"')).toEqual(['Shock']);
  });

  it('cmc / mv comparisons', () => {
    expect(names('cmc<=1 c:r')).toEqual(['Lightning Bolt', 'Ragavan, Nimble Pilferer', 'Shock']);
    expect(names('mv=2')).toEqual(['Lightning Helix']);
    expect(names('cmc>6')).toEqual(['Lim-Dûl the Necromancer']);
    expect(names('cmc:3')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Rhystic Study']);
  });

  it('r: rarity with comparisons', () => {
    expect(names('r:mythic')).toEqual(['Ragavan, Nimble Pilferer']);
    expect(names('r:m')).toEqual(['Ragavan, Nimble Pilferer']);
    expect(names('r>=rare c:r')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Ragavan, Nimble Pilferer']);
  });

  it('s: set code', () => {
    expect(names('s:mh3')).toEqual([]);
    expect(names('s:mh2')).toEqual(['Ragavan, Nimble Pilferer']);
    expect(names('set:MSC')).toEqual(['Lightning Bolt', 'Shock']);
  });

  it('is:foil / is:etched / is:dfc', () => {
    expect(names('is:foil')).toEqual(['Lightning Bolt']);
    expect(names('is:etched')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki']);
    expect(names('is:dfc')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki']);
    // is:foil filters entries, not just cards: only the foil Bolt location remains
    const g = search(index, 'bolt is:foil', EMPTY_FILTERS, 'name').groups[0];
    expect(g.items.map((i) => i.locationLabel)).toEqual(['B2-R1-03']);
    expect(g.total).toBe(1);
  });

  it('tag:, bag:, box:', () => {
    expect(names('tag:trade')).toEqual(['Rhystic Study', 'Shock']);
    expect(names('tag:staple')).toEqual(['Rhystic Study']);
    expect(names('bag:B2-R1-03')).toEqual(['Lightning Bolt', 'Lightning Helix', 'Ragavan, Nimble Pilferer']);
    expect(names('bag:b2-r1-03')).toEqual(['Lightning Bolt', 'Lightning Helix', 'Ragavan, Nimble Pilferer']);
    expect(names('bag:inbox')).toEqual(['Sol Ring']);
    expect(names('bag:B2*')).toEqual(['Lightning Bolt', 'Lightning Helix', 'Ragavan, Nimble Pilferer']);
    expect(names('box:1 c:r')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Lightning Bolt', 'Shock']);
    expect(names('box:2')).toEqual(['Lightning Bolt', 'Lightning Helix', 'Ragavan, Nimble Pilferer']);
  });

  it('price> / usd>= / eur', () => {
    expect(names('price>5')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Ragavan, Nimble Pilferer', 'Rhystic Study']);
    expect(names('usd>=1 usd<3')).toEqual(['Lim-Dûl the Necromancer', 'Sol Ring']);
    expect(names('eur>0.4')).toEqual(['Lightning Bolt']);
    // etched Fable uses the foil price
    const fable = search(index, 'fable', EMPTY_FILTERS, 'name').groups[0];
    expect(fable.maxPrice).toBe(30);
  });

  it('lang: and cond:', () => {
    expect(names('lang:ja')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki']);
    expect(names('cond:LP')).toEqual(['Ragavan, Nimble Pilferer']);
    expect(names('cond:hp')).toEqual(['Lim-Dûl the Necromancer']);
    expect(names('cond<NM')).toEqual(['Lim-Dûl the Necromancer', 'Ragavan, Nimble Pilferer']);
  });

  it('negation with -', () => {
    expect(names('c:r -t:instant')).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Ragavan, Nimble Pilferer']);
    expect(names('t:instant -bolt')).toEqual(['Lightning Helix', 'Shock']);
    expect(names('-c:r -c:c -c:u')).toEqual(['Lim-Dûl the Necromancer']);
  });

  it('or between terms', () => {
    expect(names('r:mythic or tag:staple')).toEqual(['Ragavan, Nimble Pilferer', 'Rhystic Study']);
    expect(names('t:artifact OR t:land')).toEqual(['Forest', 'Sol Ring']);
    expect(names('(c:u or c:b) t:legendary')).toEqual(['Lim-Dûl the Necromancer', 'Zur the Enchanter']);
  });

  it('the definition-of-done query: c:r t:instant cmc<=2 shows bag locations', () => {
    const result = search(index, 'c:r t:instant cmc<=2', EMPTY_FILTERS, 'name');
    expect(result.groups.map((g) => [g.name, g.total, g.items.map((i) => `${i.locationLabel}×${i.entry.quantity}`)])).toEqual([
      ['Lightning Bolt', 4, ['B1-R2-07×3', 'B2-R1-03×1']],
      ['Lightning Helix', 1, ['B2-R1-03×1']],
      ['Shock', 4, ['B1-R2-07×4']],
    ]);
  });

  it('reports errors for bad values', () => {
    expect(errs('cmc<=abc')[0]).toMatch(/needs a number/);
    expect(errs('c:purple')[0]).toMatch(/Unknown color/);
    // An is: value the app doesn't know is asked of Scryfall; its answer (here an error) is shown.
    const scry = new Map([['is:shiny', { status: 'error' as const, level: 'card' as const, oracleIds: new Set<string>(), ids: new Set<string>(), count: 0, truncated: false, error: 'Unknown is: value' }]]);
    expect(search(index, 'is:shiny', EMPTY_FILTERS, 'name', 'asc', scry).errors[0]).toMatch(/Scryfall: Unknown/);
  });

  it('sorts by price, cmc and location', () => {
    expect(search(index, 'c:r', EMPTY_FILTERS, 'price', 'desc').groups[0].name).toBe('Ragavan, Nimble Pilferer');
    expect(search(index, 't:instant', EMPTY_FILTERS, 'cmc').groups.map((g) => g.name)).toEqual(['Lightning Bolt', 'Shock', 'Lightning Helix']);
    expect(search(index, 'c:r', EMPTY_FILTERS, 'location').groups[0].items[0].locationLabel).toBe('B1-R2-07');
  });

  it('ranks exact and prefix name matches first for relevance', () => {
    expect(search(index, 'lightning', EMPTY_FILTERS, 'relevance').groups.map((g) => g.name)).toEqual(['Lightning Bolt', 'Lightning Helix']);
  });

  it('applies browse filter chips', () => {
    const r = search(index, '', { ...EMPTY_FILTERS, colors: ['R'], types: ['instant'], priceBands: ['lt1'] }, 'name');
    expect(r.groups.map((g) => g.name)).toEqual(['Lightning Bolt', 'Lightning Helix', 'Shock']);
    const m = search(index, '', { ...EMPTY_FILTERS, colors: ['M'] }, 'name');
    expect(m.groups.map((g) => g.name)).toEqual(['Lightning Helix', 'Zur the Enchanter']);
  });
});

describe('search performance', () => {
  it('searches 20,000 entries in under 100 ms', () => {
    const many: Entry[] = [];
    const cards = new Map<string, CachedCard>();
    const words = ['fire', 'storm', 'angel', 'dragon', 'shadow', 'bolt', 'growth', 'ritual', 'sphinx', 'knight', 'goblin', 'elf', 'wall', 'tower', 'path'];
    for (let i = 0; i < 5000; i++) {
      const id = `c${i}`;
      const name = `${words[i % 15]} ${words[(i * 7) % 15]} ${i}`;
      cards.set(id, card(id, name, { colors: [['W', 'U', 'B', 'R', 'G'][i % 5]], cmc: i % 8, type_line: i % 3 ? 'Creature — Elf' : 'Instant', prices: { usd: String(i % 50) } }));
    }
    for (let i = 0; i < 20000; i++) many.push(entry(`c${i % 5000}`, 1 + (i % 3), { locationId: i % 2 ? 'bagA' : 'bagB' }));
    const big = buildIndex({ ...data, entries: many, cards });
    // warm up
    search(big, 'dragon', EMPTY_FILTERS, 'relevance');
    const queries = ['dragon', 'c:r t:instant cmc<=2', 'drgaon', 'price>5 -t:creature', 'storm or angel'];
    for (const q of queries) {
      const t0 = performance.now();
      const res = search(big, q, EMPTY_FILTERS, 'relevance');
      const took = performance.now() - t0;
      expect(res.groups.length).toBeGreaterThan(0);
      expect(took).toBeLessThan(100);
    }
  });
});

describe('Scryfall-only filters', () => {
  const done = (level: 'card' | 'printing', oracleIds: string[], ids: string[] = []) => ({ status: 'done' as const, level, oracleIds: new Set(oracleIds), ids: new Set(ids), count: oracleIds.length + ids.length, truncated: false });
  const names = (q: string, scry: Map<string, ScryTermResult>) => search(index, q, EMPTY_FILTERS, 'name', 'asc', scry).groups.map((g) => g.name);

  it('matches your cards against what Scryfall found, mixed with your own filters', () => {
    const burn = done('card', ['o-bolt', 'o-shock', 'o-helix']);
    // With c:w next to it, the lookup is otag:burn c:w (Scryfall would answer with Helix only).
    const scry = new Map([['otag:burn', burn], ['otag:burn c:w', done('card', ['o-helix'])]]);
    expect(names('otag:burn', scry)).toEqual(['Lightning Bolt', 'Lightning Helix', 'Shock']);
    expect(names('otag:burn c:w', scry)).toEqual(['Lightning Helix']);
    expect(names('t:instant -otag:burn', scry)).toEqual([]);
  });

  it('matches the exact printing for printing-level filters (artist, art, frame, …)', () => {
    const scry = new Map([['artist:somebody', done('printing', [], ['sol'])]]);
    expect(names('artist:somebody', scry)).toEqual(['Sol Ring']);
  });

  it('matches nothing while the lookup is still running', () => {
    const scry = new Map([['otag:burn', { ...done('card', ['o-bolt']), status: 'loading' as const }]]);
    expect(names('otag:burn', scry)).toEqual([]);
  });
});

describe('Browse advanced fields', () => {
  const adv = (a: Partial<AdvancedFilters>, filters = EMPTY_FILTERS) => advancedQuery({ ...EMPTY_ADVANCED, ...a }, filters);
  const run = (a: Partial<AdvancedFilters>, filters = EMPTY_FILTERS, typed = '') => {
    const q = adv(a, filters);
    return search(index, combineQuery(typed, q.query), q.filters, 'name').groups.map((g) => g.name);
  };

  it('turns the form into search syntax', () => {
    expect(adv({ text: 'draw a card', typeLine: 'legendary -land', mv: { op: '<=', value: '3' } }).query).toBe('o:"draw a card" t:legendary -t:land cmc<=3');
    expect(adv({ oracleTags: ['ramp', 'mana-rock'], artTags: ['dragon'] }).query).toBe('otag:ramp otag:mana-rock art:dragon');
    expect(adv({ oracleTags: ['ramp', 'removal'], tagsMatch: 'any' }).query).toBe('(otag:ramp or otag:removal)');
    expect(adv({ keywords: ['First strike'], artist: 'Rebecca Guay', printing: ['is:fullart'] }).query).toBe('kw:"first strike" is:fullart a:"Rebecca Guay"');
    expect(adv({ power: { op: '>=', value: 'x' } }).query).toBe('');
    expect(termLevel('otag:ramp artist:"rebecca guay"')).toBe('printing');
    expect(termLevel('otag:ramp -is:reprint')).toBe('card');
    expect(scryTerms(parseQuery(adv({ oracleTags: ['ramp'], power: { op: '>=', value: '4' } }).query).ast)).toEqual(['pow>=4 otag:ramp']);
  });

  it('matches your cards with the local fields', () => {
    expect(run({ text: 'damage to any target', mv: { op: '>=', value: '2' } })).toEqual(['Lightning Helix']);
    expect(run({ typeLine: 'legendary wizard' })).toEqual(['Lim-Dûl the Necromancer', 'Zur the Enchanter']);
    expect(run({ identity: ['W', 'U', 'B'], typeLine: 'creature' })).toEqual(['Lim-Dûl the Necromancer', 'Zur the Enchanter']);
    expect(run({ places: ['inbox'] })).toEqual(['Sol Ring']);
    expect(run({ supertypes: ['Legendary'], subtypes: ['Wizard', 'Monkey'] })).toEqual(['Lim-Dûl the Necromancer', 'Ragavan, Nimble Pilferer', 'Zur the Enchanter']);
    expect(run({ subtypes: ['Human', 'Wizard'], subtypesMatch: 'all' })).toEqual(['Lim-Dûl the Necromancer', 'Zur the Enchanter']);
    expect(run({ subtypes: ['Elf'] })).toEqual([]);
    expect(subtypesOf('Enchantment — Saga // Enchantment Creature — Goblin Shaman')).toEqual(['Saga', 'Goblin', 'Shaman']);
    expect(run({ identity: ['C'] })).toEqual(['Sol Ring']);
    expect(run({ identity: ['C', 'U'], typeLine: '-land' })).toEqual(['Rhystic Study', 'Sol Ring']);
    expect(run({ languages: ['ja'] })).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki']);
    // Fable's etched copy is priced as a foil ($30).
    expect(run({ condition: 'LP', priceMin: '30' })).toEqual(['Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'Ragavan, Nimble Pilferer', 'Rhystic Study']);
    expect(run({ name: 'lightning' }, EMPTY_FILTERS, 'o:life')).toEqual(['Lightning Helix']);
  });

  it('matches the Color chips any / all / exactly / at most', () => {
    const rw = { ...EMPTY_FILTERS, colors: ['R', 'W'] };
    expect(run({ colorMode: 'any', typeLine: 'instant' }, rw)).toEqual(['Lightning Bolt', 'Lightning Helix', 'Shock']);
    expect(run({ colorMode: 'all' }, rw)).toEqual(['Lightning Helix']);
    expect(run({ colorMode: 'exact', typeLine: 'instant' }, { ...EMPTY_FILTERS, colors: ['R'] })).toEqual(['Lightning Bolt', 'Shock']);
    expect(run({ colorMode: 'within', typeLine: 'instant' }, rw)).toEqual(['Lightning Bolt', 'Lightning Helix', 'Shock']);
  });

  it('keeps a typed "or" together so the form narrows all of it', () => {
    expect(combineQuery('c:u or c:b', 't:wizard')).toBe('(c:u or c:b) t:wizard');
    expect(run({ typeLine: 'wizard' }, EMPTY_FILTERS, 'c:u or c:b')).toEqual(['Lim-Dûl the Necromancer', 'Zur the Enchanter']);
  });
});

describe('printing filters from your own card details', () => {
  it('answers is:promo, is:fullart, border: and friends without asking Scryfall', () => {
    expect(scryTerms(parseQuery('is:promo is:fullart is:borderless border:black is:showcase is:retro is:serialized -is:reprint').ast)).toEqual([]);
  });
});

describe('promo and border filters on your cards', () => {
  it('matches the printing details kept with each card', () => {
    const cards = [card('p', 'Promo Bolt', { promo: true, reprint: true, border_color: 'borderless', type_line: 'Instant' }), card('n', 'Plain Bolt', { promo: false, reprint: false, border_color: 'black', type_line: 'Instant' })];
    const idx = buildIndex({ ...data, entries: [entry('p', 1), entry('n', 1)], cards: new Map(cards.map((c) => [c.id, c])) });
    const find = (q: string) => search(idx, q, EMPTY_FILTERS, 'name').groups.map((g) => g.name);
    expect(find('is:promo')).toEqual(['Promo Bolt']);
    expect(find('-is:promo')).toEqual(['Plain Bolt']);
    expect(find('is:firstprint')).toEqual(['Plain Bolt']);
    expect(find('border:borderless')).toEqual(['Promo Bolt']);
  });
});

describe('promos on cards fetched before the promo flag was kept', () => {
  it('goes by the collector number or a promo set', () => {
    const cards = [card('a', 'Prerelease', { collector_number: '141s', set: 'dom' }), card('b', 'Promo pack', { collector_number: '240p', set: 'dom' }), card('c', 'Promo set', { collector_number: '1', set: 'pdom' }), card('d', 'Plain', { collector_number: '141', set: 'dom' })];
    const idx = buildIndex({ ...data, entries: cards.map((c) => entry(c.id, 1)), cards: new Map(cards.map((c) => [c.id, c])) });
    expect(search(idx, 'is:promo', EMPTY_FILTERS, 'name').groups.map((g) => g.name)).toEqual(['Prerelease', 'Promo pack', 'Promo set']);
  });
});

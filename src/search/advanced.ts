// The Browse filter form's advanced fields (rules text, Scryfall tags, power, formats, …), turned into
// search syntax so they share one matcher (and one Scryfall lookup) with what you type.
import type { BrowseFilters } from '../db/types';

export type NumOp = '=' | '>=' | '<=';
export interface NumField {
  op: NumOp;
  value: string;
}

export interface AdvancedFilters {
  name: string;
  /** Rules text (a phrase). */
  text: string;
  /** Type line words (each must appear). */
  typeLine: string;
  /** Legendary, Snow, Basic, … (all must apply). */
  supertypes: string[];
  /** Creature, land, artifact, … subtypes (Elf, Dragon, Equipment, Forest, …). */
  subtypes: string[];
  subtypesMatch: 'all' | 'any';
  /** How the Color chips match: any of them, all of them, exactly them, or at most them. */
  colorMode: 'any' | 'all' | 'exact' | 'within';
  /** Commander color identity: fits in a deck of these colors (W U B R G, or C for colorless). */
  identity: string[];
  mv: NumField;
  power: NumField;
  toughness: NumField;
  priceMin: string;
  priceMax: string;
  formats: string[];
  /** Scryfall function tags (otag:). */
  oracleTags: string[];
  /** Scryfall art tags (art:). */
  artTags: string[];
  /** All chosen Scryfall tags must apply (or any one of them). */
  tagsMatch: 'all' | 'any';
  keywords: string[];
  /** is:… / border:… / frame:… terms. */
  printing: string[];
  artist: string;
  flavor: string;
  languages: string[];
  /** Minimum condition (NM, LP, MP, HP), or '' for any. */
  condition: string;
  /** Where your copies are: bag, inbox, binder, out. */
  places: string[];
}

export const EMPTY_ADVANCED: AdvancedFilters = {
  name: '',
  text: '',
  typeLine: '',
  supertypes: [],
  subtypes: [],
  subtypesMatch: 'any',
  colorMode: 'any',
  identity: [],
  mv: { op: '=', value: '' },
  power: { op: '=', value: '' },
  toughness: { op: '=', value: '' },
  priceMin: '',
  priceMax: '',
  formats: [],
  oracleTags: [],
  artTags: [],
  tagsMatch: 'all',
  keywords: [],
  printing: [],
  artist: '',
  flavor: '',
  languages: [],
  condition: '',
  places: [],
};

export const FORMATS: { value: string; label: string }[] = [
  { value: 'commander', label: 'Commander' },
  { value: 'standard', label: 'Standard' },
  { value: 'pioneer', label: 'Pioneer' },
  { value: 'modern', label: 'Modern' },
  { value: 'legacy', label: 'Legacy' },
  { value: 'vintage', label: 'Vintage' },
  { value: 'pauper', label: 'Pauper' },
  { value: 'oathbreaker', label: 'Oathbreaker' },
  { value: 'brawl', label: 'Brawl' },
  { value: 'historic', label: 'Historic' },
  { value: 'timeless', label: 'Timeless' },
  { value: 'premodern', label: 'Premodern' },
];

/** Printing and card properties (promo, full art, … from your own card details; the rest checked against Scryfall). */
export const PRINTING_OPTIONS: { value: string; label: string }[] = [
  { value: 'is:firstprint', label: 'First printing' },
  { value: 'is:reprint', label: 'Reprint' },
  { value: 'is:fullart', label: 'Full art' },
  { value: 'border:borderless', label: 'Borderless' },
  { value: 'is:showcase', label: 'Showcase' },
  { value: 'is:extendedart', label: 'Extended art' },
  { value: 'is:retro', label: 'Retro / old frame' },
  { value: 'is:promo', label: 'Promo' },
  { value: 'is:textless', label: 'Textless' },
  { value: 'is:serialized', label: 'Serialized' },
  { value: 'is:reserved', label: 'Reserved List' },
  { value: 'is:gamechanger', label: 'Game Changer' },
  { value: 'is:vanilla', label: 'Vanilla' },
  { value: 'is:modal', label: 'Modal' },
];

export const PLACES: { value: string; label: string }[] = [
  { value: 'bag', label: 'In bags' },
  { value: 'inbox', label: 'Inbox' },
  { value: 'binder', label: 'Binders' },
  { value: 'out', label: 'Pulled out' },
];

export const CONDITIONS: { value: string; label: string }[] = [
  { value: '', label: 'Any condition' },
  { value: 'NM', label: 'Near Mint' },
  { value: 'LP', label: 'Lightly Played or better' },
  { value: 'MP', label: 'Moderately Played or better' },
  { value: 'HP', label: 'Heavily Played or better' },
];

/** Popular Scryfall function tags, offered as one-tap suggestions. */
export const POPULAR_FUNCTION_TAGS = [
  'ramp', 'mana-rock', 'mana-dork', 'land-ramp', 'removal', 'creature-removal', 'boardwipe', 'counterspell', 'draw', 'card-advantage',
  'tutor', 'recursion', 'reanimate', 'burn', 'lifegain', 'sacrifice-outlet', 'death-trigger', 'blink', 'protection', 'evasion',
  'anthem', 'lord', 'cost-reducer', 'mana-doubler', 'extra-turn', 'extra-combat', 'mill', 'self-mill', 'discard', 'graveyard-hate',
  'hatebear', 'wheel', 'untapper', 'cantrip', 'loot', 'impulse-draw', 'bounce', 'edict', 'copy-spell', 'ritual', 'gives-haste',
  'landfall', 'manland', 'fog', 'win-condition',
];

/** Popular Scryfall art tags. */
export const POPULAR_ART_TAGS = [
  'dragon', 'cat', 'dog', 'squirrel', 'skull', 'sword', 'moon', 'sun', 'forest', 'ocean', 'angel', 'demon', 'zombie', 'goblin',
  'elf', 'wizard', 'knight', 'castle', 'city', 'fire', 'lightning', 'skeleton', 'vampire',
];

const quote = (v: string) => (/[\s()"]/.test(v) ? `"${v.replace(/"/g, '')}"` : v);
const num = (v: string) => v.trim() !== '' && Number.isFinite(Number(v));
const anyOf = (terms: string[]) => (terms.length === 1 ? terms[0] : `(${terms.join(' or ')})`);

/** How many advanced fields are in use (for the Filters button count). */
export function advancedCount(a: AdvancedFilters): number {
  let n = 0;
  for (const k of ['name', 'text', 'typeLine', 'artist', 'flavor', 'condition'] as const) if (a[k].trim()) n++;
  for (const k of ['supertypes', 'subtypes', 'identity', 'formats', 'oracleTags', 'artTags', 'keywords', 'printing', 'languages', 'places'] as const) n += a[k].length;
  for (const k of ['mv', 'power', 'toughness'] as const) if (num(a[k].value)) n++;
  if (num(a.priceMin)) n++;
  if (num(a.priceMax)) n++;
  return n;
}

/**
 * The advanced fields as search syntax, plus the chip filters to use with it: the Color chips move into
 * the query when they should match all, exactly or at most the chosen colors.
 */
export function advancedQuery(a: AdvancedFilters, filters: BrowseFilters): { query: string; filters: BrowseFilters } {
  const t: string[] = [];
  if (a.name.trim()) t.push(`name:${quote(a.name.trim())}`);
  if (a.text.trim()) t.push(`o:${quote(a.text.trim())}`);
  for (const w of a.typeLine.trim().split(/\s+/).filter(Boolean)) t.push(w.startsWith('-') && w.length > 1 ? `-t:${w.slice(1)}` : `t:${w}`);
  for (const st of a.supertypes) t.push(`t:${quote(st.toLowerCase())}`);
  const subs = a.subtypes.map((st) => `t:${quote(st.toLowerCase())}`);
  if (subs.length) {
    if (a.subtypesMatch === 'any') t.push(anyOf(subs));
    else t.push(...subs);
  }

  let outFilters = filters;
  const wubrg = 'WUBRG'.split('').filter((c) => filters.colors.includes(c));
  const colorless = filters.colors.includes('C');
  if (a.colorMode !== 'any' && (wubrg.length || colorless)) {
    const letters = wubrg.join('').toLowerCase();
    if (a.colorMode === 'exact') t.push(`c=${letters || 'c'}`);
    else if (a.colorMode === 'within') t.push(`c<=${letters || 'c'}`);
    else if (letters) t.push(`c>=${letters}`);
    else t.push('c:c');
    if (filters.colors.includes('M')) t.push('is:multicolor');
    outFilters = { ...filters, colors: [] };
  }
  // Colorless alone: colorless commanders' decks (Kozilek, Karn); with colors it adds nothing (colorless cards fit any deck).
  const idColors = 'WUBRG'.split('').filter((c) => a.identity.includes(c));
  if (idColors.length) t.push(`id<=${idColors.join('').toLowerCase()}`);
  else if (a.identity.includes('C')) t.push('id:c');

  for (const [key, f] of [['cmc', a.mv], ['pow', a.power], ['tou', a.toughness]] as const) {
    if (num(f.value)) t.push(`${key}${f.op}${Number(f.value)}`);
  }
  if (num(a.priceMin)) t.push(`usd>=${Number(a.priceMin)}`);
  if (num(a.priceMax)) t.push(`usd<=${Number(a.priceMax)}`);
  for (const f of a.formats) t.push(`f:${f}`);

  const tags = [...a.oracleTags.map((x) => `otag:${x}`), ...a.artTags.map((x) => `art:${x}`)];
  if (tags.length) {
    if (a.tagsMatch === 'any') t.push(anyOf(tags));
    else t.push(...tags);
  }
  for (const k of a.keywords) t.push(`kw:${quote(k.toLowerCase())}`);
  t.push(...a.printing);
  if (a.artist.trim()) t.push(`a:${quote(a.artist.trim())}`);
  if (a.flavor.trim()) t.push(`ft:${quote(a.flavor.trim())}`);
  if (a.languages.length) t.push(anyOf(a.languages.map((l) => `lang:${l}`)));
  if (a.condition) t.push(`cond>=${a.condition}`);
  if (a.places.length) t.push(anyOf(a.places.map((p) => `loc:${p}`)));
  return { query: t.join(' '), filters: outFilters };
}

/** The typed query and the advanced fields as one search. */
export function combineQuery(typed: string, advanced: string): string {
  const a = typed.trim();
  if (!advanced) return a;
  if (!a) return advanced;
  // Keep a typed "x or y" together so the advanced fields narrow all of it.
  return /\bor\b/i.test(a) ? `(${a}) ${advanced}` : `${a} ${advanced}`;
}

export const SUPERTYPES = ['Legendary', 'Basic', 'Snow', 'World', 'Token', 'Ongoing', 'Elite'];

/** Subtypes on a type line ("Legendary Creature — Elf Druid // …" → Elf, Druid), both faces. */
export function subtypesOf(typeLine: string): string[] {
  const out: string[] = [];
  for (const face of typeLine.split('//')) {
    const dash = face.indexOf('—');
    if (dash < 0) continue;
    for (const w of face.slice(dash + 1).trim().split(/\s+/)) if (w) out.push(w);
  }
  return out;
}

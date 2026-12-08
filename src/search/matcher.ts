import type { Bag, Box, CachedCard, Condition, Entry } from '../db/types';
import type { ScryTermResult } from './scryfallTerms';
import { normalizeName } from '../lib/text';
import { usdPrice, unitPrice } from '../lib/format';
import { NameVocabulary } from './fuzzy';
import { parseQuery, type Op, type QueryNode } from './query';

/** One entry joined with its card data and location, ready for searching. */
export interface SearchItem {
  entry: Entry;
  card?: CachedCard;
  /** Display name (card name, or scryfall id while the card is not cached yet). */
  name: string;
  nameNorm: string;
  /** Group key: oracle id when known, else normalized name. */
  groupKey: string;
  locationLabel: string;
  bag?: Bag;
  box?: Box;
  /** Sort key for walking order: box number, row, position (inbox/out sort last). */
  locSort: number;
}

export interface MatchContext {
  vocabulary: NameVocabulary;
  /** Results of Scryfall-only terms (otag:, art:, …), looked up beforehand. Missing or still loading: no match yet. */
  scry?: Map<string, ScryTermResult>;
}

const COLOR_WORDS: Record<string, string> = {
  w: 'W', white: 'W',
  u: 'U', blue: 'U',
  b: 'B', black: 'B',
  r: 'R', red: 'R',
  g: 'G', green: 'G',
  azorius: 'WU', dimir: 'UB', rakdos: 'BR', gruul: 'RG', selesnya: 'GW',
  orzhov: 'WB', izzet: 'UR', golgari: 'BG', boros: 'RW', simic: 'GU',
  bant: 'GWU', esper: 'WUB', grixis: 'UBR', jund: 'BRG', naya: 'RGW',
  abzan: 'WBG', jeskai: 'URW', sultai: 'BGU', mardu: 'RWB', temur: 'GUR',
};

function parseColors(value: string): { set: Set<string>; special?: 'colorless' | 'multicolor'; count?: number } | null {
  const v = value.toLowerCase();
  if (/^\d+$/.test(v)) return { set: new Set(), count: Number(v) };
  if (v === 'c' || v === 'colorless') return { set: new Set(), special: 'colorless' };
  if (v === 'm' || v === 'multicolor' || v === 'multi') return { set: new Set(), special: 'multicolor' };
  if (COLOR_WORDS[v]) return { set: new Set(COLOR_WORDS[v].split('')) };
  if (/^[wubrg]+$/.test(v)) return { set: new Set(v.toUpperCase().split('')) };
  return null;
}

function compareNum(a: number, op: Op, b: number): boolean {
  switch (op) {
    case ':':
    case '=':
      return a === b;
    case '!=':
      return a !== b;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '>=':
      return a >= b;
  }
}

function compareSets(have: Set<string>, op: Op, want: Set<string>, colonMeans: '>=' | '<='): boolean {
  const effective = op === ':' ? colonMeans : op;
  const subset = [...have].every((c) => want.has(c));
  const superset = [...want].every((c) => have.has(c));
  switch (effective) {
    case '=':
      return subset && superset;
    case '!=':
      return !(subset && superset);
    case '<=':
      return subset;
    case '>=':
      return superset;
    case '<':
      return subset && have.size < want.size;
    case '>':
      return superset && have.size > want.size;
    default:
      return false;
  }
}

function colorPredicate(field: 'c' | 'id', op: Op, value: string): ((item: SearchItem) => boolean) | null {
  const parsed = parseColors(value);
  if (!parsed) return null;
  const pick = (item: SearchItem) => new Set(field === 'c' ? item.card?.colors ?? [] : item.card?.color_identity ?? []);
  if (parsed.count !== undefined) return (item) => !!item.card && compareNum(pick(item).size, op, parsed.count!);
  if (parsed.special === 'colorless') {
    return (item) => !!item.card && (op === '!=' ? pick(item).size > 0 : pick(item).size === 0);
  }
  if (parsed.special === 'multicolor') {
    return (item) => !!item.card && (op === '!=' ? pick(item).size < 2 : pick(item).size >= 2);
  }
  // Scryfall semantics: c: means "at least these colors", id: means "within this identity".
  return (item) => !!item.card && compareSets(pick(item), op, parsed.set, field === 'c' ? '>=' : '<=');
}

const RARITY_RANK: Record<string, number> = { common: 0, uncommon: 1, rare: 2, mythic: 3, special: 4, bonus: 5 };
const RARITY_ALIAS: Record<string, string> = { c: 'common', u: 'uncommon', r: 'rare', m: 'mythic', s: 'special', b: 'bonus' };
const COND_RANK: Record<Condition, number> = { DMG: 0, HP: 1, MP: 2, LP: 3, NM: 4 };

function textOf(card: CachedCard | undefined, key: 'type_line' | 'oracle_text'): string {
  if (!card) return '';
  const parts = [card[key] ?? ''];
  for (const f of card.card_faces ?? []) parts.push(f[key] ?? '');
  return parts.join('\n').toLowerCase();
}

function wildcardMatch(label: string, pattern: string): boolean {
  const l = label.toUpperCase();
  const p = pattern.toUpperCase();
  if (p.endsWith('*')) return l.startsWith(p.slice(0, -1));
  return l === p;
}

/** Compiles one AST node into a predicate. Errors are pushed to `errors`. */
export function compileNode(node: QueryNode, ctx: MatchContext, errors: string[]): (item: SearchItem) => boolean {
  switch (node.kind) {
    case 'all':
      return () => true;
    case 'and': {
      const ps = node.items.map((n) => compileNode(n, ctx, errors));
      return (item) => ps.every((p) => p(item));
    }
    case 'or': {
      const ps = node.items.map((n) => compileNode(n, ctx, errors));
      return (item) => ps.some((p) => p(item));
    }
    case 'not': {
      const p = compileNode(node.item, ctx, errors);
      return (item) => !p(item);
    }
    case 'name':
      return compileName(node.value, node.exact, ctx);
    case 'term':
      return compileTerm(node.field, node.op, node.value, ctx, errors);
    case 'scry': {
      const r = ctx.scry?.get(node.query);
      if (!r || r.status !== 'done') {
        if (r?.status === 'error') errors.push(`Scryfall: ${r.error}`);
        return () => false;
      }
      return r.level === 'printing' ? (item) => r.ids.has(item.entry.scryfallId) : (item) => Boolean(item.card?.oracle_id && r.oracleIds.has(item.card.oracle_id)) || r.ids.has(item.entry.scryfallId);
    }
  }
}

function compileName(value: string, exact: boolean, ctx: MatchContext): (item: SearchItem) => boolean {
  const norm = normalizeName(value);
  if (!norm) return () => true;
  if (exact) return (item) => item.nameNorm === norm || item.nameNorm.split(' // ')[0] === norm || normalizeName(item.name.split('//')[0]) === norm;
  const words = norm.split(' ').filter(Boolean);
  const matchers = words.map((w) => {
    const expanded = ctx.vocabulary.expand(w);
    if (expanded === null) return (name: string) => name.includes(w);
    if (!expanded.size) return () => false;
    return (name: string) => name.split(' ').some((t) => expanded.has(t));
  });
  return (item) => matchers.every((m) => m(item.nameNorm));
}

function compileTerm(field: string, op: Op, rawValue: string, _ctx: MatchContext, errors: string[]): (item: SearchItem) => boolean {
  const value = rawValue.trim();
  const lower = value.toLowerCase();
  const num = Number(value);
  const needNumber = () => {
    if (!Number.isFinite(num)) {
      errors.push(`"${field}${op}${value}" needs a number`);
      return false;
    }
    return true;
  };
  switch (field) {
    case 'c':
    case 'id': {
      const p = colorPredicate(field, op, value);
      if (!p) {
        errors.push(`Unknown color "${value}"`);
        return () => true;
      }
      return p;
    }
    case 't': {
      const re = new RegExp(`(?:^|[^\\p{L}])${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
      return op === '!=' ? (item) => !re.test(textOf(item.card, 'type_line')) : (item) => re.test(textOf(item.card, 'type_line'));
    }
    case 'o': {
      const usesSelf = lower.includes('~');
      return (item) => {
        const text = textOf(item.card, 'oracle_text');
        const want = usesSelf ? lower.replace(/~/g, item.name.toLowerCase()) : lower;
        const hit = text.includes(want);
        return op === '!=' ? !hit : hit;
      };
    }
    case 'cmc':
      if (!needNumber()) return () => true;
      return (item) => !!item.card && compareNum(item.card.cmc ?? 0, op, num);
    case 'r': {
      const r = RARITY_ALIAS[lower] ?? lower;
      if (RARITY_RANK[r] === undefined) {
        errors.push(`Unknown rarity "${value}"`);
        return () => true;
      }
      return (item) => !!item.card && RARITY_RANK[item.card.rarity] !== undefined && compareNum(RARITY_RANK[item.card.rarity], op, RARITY_RANK[r]);
    }
    case 's':
      return op === '!=' ? (item) => item.card?.set !== lower : (item) => item.card?.set === lower;
    case 'cn':
      return (item) => (item.card?.collector_number ?? '').toLowerCase() === lower;
    case 'is':
    case 'not': {
      const p = isPredicate(lower);
      if (!p) {
        errors.push(`Unknown "is:${value}"`);
        return () => true;
      }
      const neg = (field === 'not') !== (op === '!=');
      return neg ? (item) => !p(item) : p;
    }
    case 'border':
      return op === '!=' ? (item) => item.card?.border_color !== lower : (item) => item.card?.border_color === lower;
    case 'tag':
      return op === '!=' ? (item) => !item.entry.tags.includes(lower) : (item) => item.entry.tags.some((t) => t.toLowerCase() === lower);
    case 'bag':
      return op === '!=' ? (item) => !wildcardMatch(item.locationLabel, value) : (item) => wildcardMatch(item.locationLabel, value);
    case 'box':
      if (!needNumber()) return () => true;
      return (item) => !!item.box && compareNum(item.box.number, op, num);
    case 'row':
      if (!needNumber()) return () => true;
      return (item) => !!item.bag && compareNum(item.bag.row, op, num);
    case 'usd':
      if (!needNumber()) return () => true;
      return (item) => {
        const p = usdPrice(item.card, item.entry.finish);
        return p != null && compareNum(p, op, num);
      };
    case 'eur':
      if (!needNumber()) return () => true;
      return (item) => {
        const p = unitPrice(item.card, item.entry.finish, { currency: 'EUR', cadMultiplier: 1 });
        return p != null && compareNum(p, op, num);
      };
    case 'lang':
      return op === '!=' ? (item) => item.entry.language !== lower : (item) => item.entry.language === lower;
    case 'cond': {
      const c = value.toUpperCase() as Condition;
      if (COND_RANK[c] === undefined) {
        errors.push(`Unknown condition "${value}"`);
        return () => true;
      }
      return (item) => compareNum(COND_RANK[item.entry.condition], op, COND_RANK[c]);
    }
    case 'qty':
      if (!needNumber()) return () => true;
      return (item) => compareNum(item.entry.quantity, op, num);
    case 'name': {
      const n = normalizeName(value);
      return op === '!=' ? (item) => !item.nameNorm.includes(n) : (item) => item.nameNorm.includes(n);
    }
    case 'f':
      return (item) => {
        const l = item.card?.legalities?.[lower];
        const legal = l === 'legal' || l === 'restricted';
        return op === '!=' ? !legal : legal;
      };
    case 'loc':
      return (item) => (op === '!=' ? item.entry.locationType !== lower : item.entry.locationType === lower);
    default:
      errors.push(`Unknown filter "${field}"`);
      return () => true;
  }
}

/**
 * A promo printing: Scryfall's flag, or (for cards fetched before it was kept) the usual signs: a
 * collector number ending in p, s or ★ (141p, 240s) or a promo set (PDOM, PLST is not one).
 */
export function isPromo(c: SearchItem['card']): boolean {
  if (!c) return false;
  if (c.promo !== undefined) return c.promo;
  return /[ps★]$/i.test(c.collector_number) || (/^p[a-z0-9]{3}$/.test(c.set) && c.set !== 'plst');
}

function isPredicate(v: string): ((item: SearchItem) => boolean) | null {
  switch (v) {
    case 'foil':
      return (i) => i.entry.finish === 'foil';
    case 'nonfoil':
      return (i) => i.entry.finish === 'nonfoil';
    case 'etched':
      return (i) => i.entry.finish === 'etched';
    case 'dfc':
    case 'doublefaced':
      return (i) => ['transform', 'modal_dfc', 'meld', 'reversible_card', 'double_faced_token'].includes(i.card?.layout ?? '');
    case 'mdfc':
      return (i) => i.card?.layout === 'modal_dfc';
    case 'transform':
      return (i) => i.card?.layout === 'transform';
    case 'split':
      return (i) => i.card?.layout === 'split';
    case 'multicolor':
    case 'multi':
      return (i) => (i.card?.colors.length ?? 0) >= 2;
    case 'colorless':
      return (i) => !!i.card && i.card.colors.length === 0;
    case 'commander':
      return (i) => {
        const tl = (i.card?.type_line ?? '').toLowerCase();
        return tl.includes('legendary') && tl.includes('creature');
      };
    case 'inbox':
      return (i) => i.entry.locationType === 'inbox';
    case 'binder':
      return (i) => i.entry.locationType === 'binder';
    case 'out':
    case 'pulled':
      return (i) => i.entry.locationType === 'out';
    case 'bagged':
      return (i) => i.entry.locationType === 'bag';
    case 'tagged':
      return (i) => i.entry.tags.length > 0;
    case 'promo':
      return (i) => isPromo(i.card);
    case 'reprint':
      return (i) => !!i.card?.reprint;
    case 'firstprint':
    case 'firstprinting':
      return (i) => i.card?.reprint === false;
    case 'fullart':
    case 'full':
      return (i) => !!i.card?.full_art;
    case 'borderless':
      return (i) => i.card?.border_color === 'borderless';
    case 'showcase':
      return (i) => !!i.card?.frame_effects?.includes('showcase');
    case 'extendedart':
    case 'extended':
      return (i) => !!i.card?.frame_effects?.includes('extendedart');
    case 'retro':
    case 'oldframe':
      return (i) => i.card?.frame === '1993' || i.card?.frame === '1997';
    case 'textless':
      return (i) => !!i.card?.textless;
    case 'serialized':
      return (i) => !!i.card?.promo_types?.includes('serialized');
    case 'unresolved':
      return (i) => !i.card;
    default:
      return null;
  }
}

export interface CompiledQuery {
  predicate: (item: SearchItem) => boolean;
  errors: string[];
  nameText: string;
}

export function compileQuery(input: string, ctx: MatchContext): CompiledQuery {
  const parsed = parseQuery(input);
  const errors = [...parsed.errors];
  const predicate = compileNode(parsed.ast, ctx, errors);
  return { predicate, errors, nameText: parsed.nameText };
}

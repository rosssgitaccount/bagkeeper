import type { Bag, Box, BrowseFilters, CachedCard, Entry, PullList, SortKey } from '../db/types';
import { INBOX_ID } from '../db/types';
import { formatLabel } from '../lib/labels';
import { normalizeName } from '../lib/text';
import { usdPrice } from '../lib/format';
import { NameVocabulary } from './fuzzy';
import { compileQuery, type SearchItem } from './matcher';
import type { ScryTermResult } from './scryfallTerms';

export interface CollectionData {
  entries: Entry[];
  cards: Map<string, CachedCard>;
  bags: Bag[];
  boxes: Box[];
  pullLists: PullList[];
  labelFormat: string;
  /** Binder names by id (several physical binders). */
  binderNames?: Map<string, string>;
}

export interface CollectionIndex {
  items: SearchItem[];
  vocabulary: NameVocabulary;
  bagLabel: Map<string, string>;
  bagById: Map<string, Bag>;
  boxById: Map<string, Box>;
}

const LOC_INBOX = 1e9;
const LOC_OUT = 2e9;

export function bagSortKey(box: Box | undefined, bag: Bag): number {
  return (box?.number ?? 999) * 1e6 + bag.row * 1e3 + bag.position;
}

export function buildIndex(data: CollectionData): CollectionIndex {
  const boxById = new Map(data.boxes.map((b) => [b.id, b]));
  const bagById = new Map(data.bags.map((b) => [b.id, b]));
  const pullById = new Map(data.pullLists.map((p) => [p.id, p]));
  const bagLabel = new Map<string, string>();
  for (const bag of data.bags) {
    const box = boxById.get(bag.boxId);
    bagLabel.set(bag.id, formatLabel(data.labelFormat, box?.number ?? 0, bag.row, bag.position));
  }
  const items: SearchItem[] = data.entries.map((entry) => {
    const card = data.cards.get(entry.scryfallId);
    const name = card?.name ?? 'Loading card…';
    const nameNorm = normalizeName(name);
    let locationLabel = 'Inbox';
    let bag: Bag | undefined;
    let box: Box | undefined;
    let locSort = LOC_INBOX;
    if (entry.locationType === 'bag') {
      bag = bagById.get(entry.locationId);
      box = bag ? boxById.get(bag.boxId) : undefined;
      locationLabel = bag ? bagLabel.get(bag.id)! : 'Unknown bag';
      locSort = bag ? bagSortKey(box, bag) : LOC_INBOX - 1;
    } else if (entry.locationType === 'out') {
      const list = pullById.get(entry.locationId);
      locationLabel = list?.kind === 'deck' ? `Deck: ${list.name}` : `Out: ${list?.name ?? 'deck'}`;
      locSort = LOC_OUT;
    } else if (entry.locationType === 'binder') {
      locationLabel = data.binderNames?.get(entry.locationId) ?? 'Binder';
      locSort = LOC_INBOX - 0.5;
    } else if (entry.locationId !== INBOX_ID) {
      locationLabel = 'Inbox';
    }
    return {
      entry,
      card,
      name,
      nameNorm,
      groupKey: card?.oracle_id ?? (card ? nameNorm : `id:${entry.scryfallId}`),
      locationLabel,
      bag,
      box,
      locSort,
    };
  });
  const vocabulary = new NameVocabulary(new Set(items.map((i) => i.nameNorm)));
  return { items, vocabulary, bagLabel, bagById, boxById };
}

export const PRICE_BANDS: { id: string; label: string; test: (p: number) => boolean }[] = [
  { id: 'lt1', label: '<$1', test: (p) => p < 1 },
  { id: '1to5', label: '$1–5', test: (p) => p >= 1 && p < 5 },
  { id: '5to20', label: '$5–20', test: (p) => p >= 5 && p < 20 },
  { id: 'gt20', label: '$20+', test: (p) => p >= 20 },
];

export const TYPE_FILTERS = ['creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'planeswalker', 'land', 'battle'];

export function filterPredicate(f: BrowseFilters): (item: SearchItem) => boolean {
  const checks: ((item: SearchItem) => boolean)[] = [];
  if (f.colors.length) {
    checks.push((item) => {
      const colors = item.card?.colors ?? [];
      return f.colors.some((c) => (c === 'C' ? colors.length === 0 : c === 'M' ? colors.length >= 2 : colors.includes(c)));
    });
  }
  if (f.types.length) {
    checks.push((item) => {
      const tl = (item.card?.type_line ?? '').toLowerCase();
      return f.types.some((t) => tl.includes(t));
    });
  }
  if (f.rarities.length) checks.push((item) => f.rarities.includes(item.card?.rarity ?? ''));
  if (f.sets.length) checks.push((item) => f.sets.includes(item.card?.set ?? ''));
  if (f.finishes.length) checks.push((item) => f.finishes.includes(item.entry.finish));
  if (f.tags.length) checks.push((item) => item.entry.tags.some((t) => f.tags.includes(t)));
  if (f.priceBands.length) {
    const bands = PRICE_BANDS.filter((b) => f.priceBands.includes(b.id));
    checks.push((item) => {
      const p = usdPrice(item.card, item.entry.finish);
      return p != null && bands.some((b) => b.test(p));
    });
  }
  return (item) => checks.every((c) => c(item));
}

export interface ResultGroup {
  key: string;
  name: string;
  /** Representative printing (first matching item with card data). */
  card?: CachedCard;
  items: SearchItem[];
  total: number;
  /** Relevance score (lower is better). */
  score: number;
  maxPrice: number;
  latestAdded: number;
  firstLoc: number;
}

function relevance(nameNorm: string, text: string): number {
  if (!text) return 0;
  if (nameNorm === text) return 0;
  if (nameNorm.startsWith(text)) return 1;
  if (nameNorm.includes(` ${text}`)) return 2;
  if (nameNorm.includes(text)) return 3;
  return 4;
}

const COLOR_ORDER = ['W', 'U', 'B', 'R', 'G'];
function colorSortKey(card?: CachedCard): number {
  if (!card) return 99;
  const c = card.colors ?? [];
  if (c.length === 0) return (card.type_line ?? '').toLowerCase().includes('land') ? 8 : 7;
  if (c.length > 1) return 6;
  return COLOR_ORDER.indexOf(c[0]) + 1;
}

export interface SearchResult {
  groups: ResultGroup[];
  errors: string[];
  matchedEntries: number;
  tookMs: number;
}

export function search(index: CollectionIndex, query: string, filters: BrowseFilters, sort: SortKey, dir: 'asc' | 'desc' = 'asc', scry?: Map<string, ScryTermResult>): SearchResult {
  const t0 = performance.now();
  const compiled = compileQuery(query, { vocabulary: index.vocabulary, scry });
  const fp = filterPredicate(filters);
  const groups = new Map<string, ResultGroup>();
  const text = normalizeName(compiled.nameText);
  let matched = 0;
  for (const item of index.items) {
    if (!compiled.predicate(item) || !fp(item)) continue;
    matched++;
    let g = groups.get(item.groupKey);
    if (!g) {
      g = { key: item.groupKey, name: item.name, card: item.card, items: [], total: 0, score: relevance(item.nameNorm, text), maxPrice: 0, latestAdded: 0, firstLoc: Infinity };
      groups.set(item.groupKey, g);
    }
    g.items.push(item);
    g.total += item.entry.quantity;
    g.maxPrice = Math.max(g.maxPrice, usdPrice(item.card, item.entry.finish) ?? 0);
    g.latestAdded = Math.max(g.latestAdded, item.entry.addedAt);
    g.firstLoc = Math.min(g.firstLoc, item.locSort);
    if (!g.card && item.card) g.card = item.card;
  }
  const list = [...groups.values()];
  for (const g of list) g.items.sort((a, b) => a.locSort - b.locSort || a.entry.finish.localeCompare(b.entry.finish));
  const byName = (a: ResultGroup, b: ResultGroup) => a.name.localeCompare(b.name);
  const cmp: Record<SortKey, (a: ResultGroup, b: ResultGroup) => number> = {
    relevance: (a, b) => a.score - b.score || byName(a, b),
    name: byName,
    price: (a, b) => a.maxPrice - b.maxPrice || byName(a, b),
    cmc: (a, b) => (a.card?.cmc ?? 0) - (b.card?.cmc ?? 0) || byName(a, b),
    color: (a, b) => colorSortKey(a.card) - colorSortKey(b.card) || byName(a, b),
    set: (a, b) => (a.card?.set ?? '').localeCompare(b.card?.set ?? '') || byName(a, b),
    added: (a, b) => a.latestAdded - b.latestAdded || byName(a, b),
    location: (a, b) => a.firstLoc - b.firstLoc || byName(a, b),
  };
  const sorter = cmp[sort] ?? byName;
  list.sort(dir === 'desc' ? (a, b) => -sorter(a, b) : sorter);
  return { groups: list, errors: compiled.errors, matchedEntries: matched, tookMs: performance.now() - t0 };
}

/** Default direction for each sort key (price and date read best high-to-low). */
export function defaultDir(sort: SortKey): 'asc' | 'desc' {
  return sort === 'price' || sort === 'added' ? 'desc' : 'asc';
}

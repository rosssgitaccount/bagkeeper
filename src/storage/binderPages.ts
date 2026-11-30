// Lays the Binder's cards out in pockets and pages, like the physical binder.
//
// The default is the layout most collectors use: sections by color in WUBRG order, then multicolor,
// colorless and lands, A–Z inside each section, and every section starting on a new page. You can find
// any card from its color and name, and adding a card only shifts pockets inside its own section.
import type { BinderSort, CachedCard } from '../db/types';
import { usdPrice } from '../lib/format';
import type { SearchItem } from '../search/matcher';

export interface Pocket {
  item: SearchItem;
  /** Copies in this pocket (1 unless copies share a pocket). */
  quantity: number;
  /** Section this pocket belongs to ("Blue", "Lands", …); empty when the sort has no sections. */
  section: string;
}

export interface BinderPage {
  pockets: Pocket[];
  /** Sections on this page, in order. */
  sections: string[];
}

export interface BinderLayoutSettings {
  binderCols: number;
  binderRows: number;
  binderSort: BinderSort;
  binderStackCopies: boolean;
  /** Start each section (color, type, …) on a new page. */
  binderSectionPages: boolean;
}

export const BINDER_SORTS: { value: BinderSort; label: string; hint: string }[] = [
  { value: 'color', label: 'Color, then name (recommended)', hint: 'White, Blue, Black, Red, Green, Multicolor, Colorless, Lands; A–Z in each.' },
  { value: 'color-cmc', label: 'Color, then mana value', hint: 'Same color sections; cheapest spells first, then A–Z.' },
  { value: 'type', label: 'Card type', hint: 'Creatures, Planeswalkers, Instants, Sorceries, Artifacts, Enchantments, Battles, Lands; A–Z in each.' },
  { value: 'land', label: 'Nonland / land', hint: 'Spells first, then lands; A–Z in each.' },
  { value: 'rarity', label: 'Rarity', hint: 'Mythic, Rare, Uncommon, Common, Special; A–Z in each.' },
  { value: 'set', label: 'Set', hint: 'Oldest set first, in collector number order.' },
  { value: 'name', label: 'Name (A–Z)', hint: 'One alphabetical run, no sections.' },
  { value: 'price', label: 'Price (highest first)', hint: 'Most valuable cards at the front.' },
  { value: 'added', label: 'Order added', hint: 'Each new card takes the next empty pocket; nothing ever shifts.' },
];

const COLOR_NAMES: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const WUBRG = ['W', 'U', 'B', 'R', 'G'];
const TYPES = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Battle', 'Land'];
const TYPE_SECTION: Record<string, string> = {
  Creature: 'Creatures',
  Planeswalker: 'Planeswalkers',
  Instant: 'Instants',
  Sorcery: 'Sorceries',
  Artifact: 'Artifacts',
  Enchantment: 'Enchantments',
  Battle: 'Battles',
  Land: 'Lands',
};
const RARITIES = ['mythic', 'rare', 'uncommon', 'common'];

function frontType(card?: CachedCard): string {
  return card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '';
}

function isLand(card?: CachedCard): boolean {
  return /\bLand\b/.test(frontType(card));
}

function isBasic(card?: CachedCard): boolean {
  return /\bBasic\b/.test(frontType(card));
}

interface Section {
  rank: number;
  label: string;
  /** Extra ordering inside the section before the name (e.g. color pair, mana value). */
  sub: number | string;
}

/** The section a card goes in for a sort (rank orders the sections). */
export function sectionOf(item: SearchItem, sort: BinderSort): Section {
  const card = item.card;
  switch (sort) {
    case 'color':
    case 'color-cmc': {
      const colors = card?.colors ?? [];
      const cmc = sort === 'color-cmc' ? card?.cmc ?? 0 : 0;
      if (isLand(card) && !/Creature/.test(frontType(card))) return { rank: 8, label: 'Lands', sub: isBasic(card) ? 1 : 0 };
      if (!colors.length) return { rank: 7, label: 'Colorless', sub: cmc };
      if (colors.length > 1) {
        // Multicolor: two-color pairs first, then three, …; each combination together, in WUBRG order.
        const combo = WUBRG.filter((c) => colors.includes(c)).map((c) => WUBRG.indexOf(c)).join('');
        return { rank: 6, label: 'Multicolor', sub: `${colors.length}${combo}${String(cmc).padStart(3, '0')}` };
      }
      const i = WUBRG.indexOf(colors[0]);
      return { rank: i + 1, label: COLOR_NAMES[colors[0]] ?? 'Other', sub: cmc };
    }
    case 'type': {
      const t = frontType(card);
      // Lands that are also creatures (Dryad Arbor) count as creatures; artifact creatures as creatures.
      const k = TYPES.findIndex((x) => t.includes(x));
      return k >= 0 ? { rank: k, label: TYPE_SECTION[TYPES[k]], sub: 0 } : { rank: 99, label: 'Other', sub: 0 };
    }
    case 'land':
      return isLand(card) ? { rank: 1, label: 'Lands', sub: isBasic(card) ? 1 : 0 } : { rank: 0, label: 'Nonland', sub: 0 };
    case 'rarity': {
      const k = RARITIES.indexOf(card?.rarity ?? '');
      return k >= 0 ? { rank: k, label: (card?.rarity ?? '').replace(/^./, (c) => c.toUpperCase()), sub: 0 } : { rank: 9, label: 'Special', sub: 0 };
    }
    case 'set':
      return { rank: 0, label: card?.set_name ?? '', sub: `${card?.released_at ?? ''}|${card?.set ?? ''}` };
    default:
      return { rank: 0, label: '', sub: 0 };
  }
}

function collector(n: string | undefined): number {
  const m = /\d+/.exec(n ?? '');
  return m ? Number(m[0]) : 0;
}

function cmpSub(a: number | string, b: number | string): number {
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
}

export function sortBinder(items: SearchItem[], sort: BinderSort): { item: SearchItem; section: string }[] {
  const byName = (a: SearchItem, b: SearchItem) => a.name.localeCompare(b.name) || (a.card?.set ?? '').localeCompare(b.card?.set ?? '');
  const keyed = items.map((item) => ({ item, s: sectionOf(item, sort) }));
  keyed.sort((x, y) => {
    const a = x.item;
    const b = y.item;
    switch (sort) {
      case 'added':
        return (a.entry.bagSeq ?? 0) - (b.entry.bagSeq ?? 0) || a.entry.addedAt - b.entry.addedAt || byName(a, b);
      case 'price':
        return (usdPrice(b.card, b.entry.finish) ?? 0) - (usdPrice(a.card, a.entry.finish) ?? 0) || byName(a, b);
      case 'name':
        return byName(a, b);
      case 'set':
        return cmpSub(x.s.sub, y.s.sub) || collector(a.card?.collector_number) - collector(b.card?.collector_number) || byName(a, b);
      default:
        return x.s.rank - y.s.rank || cmpSub(x.s.sub, y.s.sub) || byName(a, b);
    }
  });
  return keyed.map((k) => ({ item: k.item, section: k.s.label }));
}

/** Pages of pockets (a page may be partly empty at the end of a section or of the binder). */
export function layoutBinder(items: SearchItem[], s: BinderLayoutSettings): BinderPage[] {
  const per = Math.max(1, s.binderCols * s.binderRows);
  const pages: BinderPage[] = [];
  let page: BinderPage | null = null;
  const sectioned = s.binderSectionPages && !['name', 'price', 'added'].includes(s.binderSort);
  for (const { item, section } of sortBinder(items, s.binderSort)) {
    const copies = s.binderStackCopies ? [item.entry.quantity] : Array.from({ length: item.entry.quantity }, () => 1);
    for (const quantity of copies) {
      const newSection = page && page.sections[page.sections.length - 1] !== section;
      if (!page || page.pockets.length >= per || (sectioned && newSection)) {
        page = { pockets: [], sections: [] };
        pages.push(page);
      }
      if (page.sections[page.sections.length - 1] !== section) page.sections.push(section);
      page.pockets.push({ item, quantity, section });
    }
  }
  return pages;
}

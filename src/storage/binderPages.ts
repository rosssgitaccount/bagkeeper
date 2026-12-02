// Lays the Binder's cards out in pockets and pages, like the physical binder.
//
// The default is the layout most collectors use: sections by color in WUBRG order, then multicolor,
// colorless and lands, A–Z inside each section, and every section starting on a new page. You can find
// any card from its color and name, and adding a card only shifts pockets inside its own section.
import type { BinderPlan, BinderSort, CachedCard } from '../db/types';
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

export const BINDER_SORTS: { value: BinderSort; label: string; hint: string }[] = [
  { value: 'color', label: 'Color, then name (recommended)', hint: 'White, Blue, Black, Red, Green, Multicolor, Colorless, Lands; A–Z in each.' },
  { value: 'color-cmc', label: 'Color, then mana value', hint: 'Same color sections; cheapest spells first, then A–Z.' },
  { value: 'color-price', label: 'Color, then price', hint: 'Same color sections; most valuable cards first in each.' },
  { value: 'type', label: 'Card type', hint: 'Creatures, Planeswalkers, Instants, Sorceries, Artifacts, Enchantments, Battles, Lands; A–Z in each.' },
  { value: 'land', label: 'Nonland / land', hint: 'Spells first, then lands; A–Z in each.' },
  { value: 'rarity', label: 'Rarity', hint: 'Mythic, Rare, Uncommon, Common, Special; A–Z in each.' },
  { value: 'set', label: 'Set', hint: 'Oldest set first, in collector number order.' },
  { value: 'name', label: 'Name (A–Z)', hint: 'One alphabetical run, no sections.' },
  { value: 'price', label: 'Price (highest first)', hint: 'Most valuable cards at the front.' },
  { value: 'added', label: 'Order added', hint: 'Each new card takes the next empty pocket; nothing ever shifts.' },
  { value: 'custom', label: 'Custom (your own layout)', hint: 'Drag cards wherever you like; nothing is ever sorted. New cards take the first empty pocket.' },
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
    case 'color-cmc':
    case 'color-price': {
      const colors = card?.colors ?? [];
      const cmc = sort === 'color-cmc' ? card?.cmc ?? 0 : 0;
      // Color, then price: most valuable first inside every section.
      const price = -(usdPrice(card, item.entry.finish) ?? 0);
      if (isLand(card) && !/Creature/.test(frontType(card))) return { rank: 8, label: 'Lands', sub: sort === 'color-price' ? price : isBasic(card) ? 1 : 0 };
      if (!colors.length) return { rank: 7, label: 'Colorless', sub: sort === 'color-price' ? price : cmc };
      if (sort === 'color-price' && colors.length > 1) return { rank: 6, label: 'Multicolor', sub: price };
      if (colors.length > 1) {
        // Multicolor: two-color pairs first, then three, …; each combination together, in WUBRG order.
        const combo = WUBRG.filter((c) => colors.includes(c)).map((c) => WUBRG.indexOf(c)).join('');
        return { rank: 6, label: 'Multicolor', sub: `${colors.length}${combo}${String(cmc).padStart(3, '0')}` };
      }
      const i = WUBRG.indexOf(colors[0]);
      return { rank: i + 1, label: COLOR_NAMES[colors[0]] ?? 'Other', sub: sort === 'color-price' ? price : cmc };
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

/** Puts section labels in your order: listed ones first (in that order), the rest keep their usual order. */
export function applySectionOrder(labels: string[], order?: string[]): string[] {
  if (!order?.length) return labels;
  const listed = order.filter((l) => labels.includes(l));
  return [...listed, ...labels.filter((l) => !listed.includes(l))];
}

export function sortBinder(items: SearchItem[], sort: BinderSort, order?: string[]): { item: SearchItem; section: string }[] {
  const byName = (a: SearchItem, b: SearchItem) => a.name.localeCompare(b.name) || (a.card?.set ?? '').localeCompare(b.card?.set ?? '');
  const keyed = items.map((item) => {
    const s = sectionOf(item, sort);
    // A custom section order replaces the usual section ranking.
    const k = order?.length ? order.indexOf(s.label) : -1;
    return { item, s: k >= 0 ? { ...s, rank: k - 1000 } : s };
  });
  keyed.sort((x, y) => {
    const a = x.item;
    const b = y.item;
    switch (sort) {
      case 'added':
        return (a.entry.bagSeq ?? 0) - (b.entry.bagSeq ?? 0) || a.entry.addedAt - b.entry.addedAt || byName(a, b);
      case 'custom': {
        // Your layout: where each card is now (cards without a pocket yet go after, in the order added).
        const pa = Math.min(...(a.entry.binderSlots ?? []), Infinity);
        const pb = Math.min(...(b.entry.binderSlots ?? []), Infinity);
        return (pa === pb ? 0 : pa < pb ? -1 : 1) || (a.entry.bagSeq ?? 0) - (b.entry.bagSeq ?? 0) || byName(a, b);
      }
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

export interface BinderLayoutInput {
  cols: number;
  rows: number;
  sort: BinderSort;
  stackCopies: boolean;
  /** Ring binders: start each section on a new page. */
  sectionPages: boolean;
  type?: 'ring' | 'fixed';
  sheets: number;
  plan?: BinderPlan;
  sectionOrder?: string[];
}

export interface SectionInfo {
  label: string;
  /** 1-based first page. */
  firstPage: number;
  pages: number;
  used: number;
  /** Pockets in the section's own pages. */
  capacity: number;
}

export interface BinderLayoutResult {
  pages: BinderPage[];
  sections: SectionInfo[];
  /** Fixed binders: cards that don't fit in their section's pages (or whose section isn't in the plan). */
  overflow: Pocket[];
  /** Fixed binder without a usable page plan (none yet, or made for another layout, size or sort). */
  needsPlan: boolean;
}

const UNSECTIONED: BinderSort[] = ['name', 'price', 'added', 'custom'];

/** Every section a sort can have, in order (so a color with no cards yet still gets room in a fixed binder). */
export function sectionsFor(sort: BinderSort, present: string[], order?: string[]): string[] {
  const all: Partial<Record<BinderSort, string[]>> = {
    color: ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Lands'],
    'color-cmc': ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Lands'],
    'color-price': ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Lands'],
    type: ['Creatures', 'Planeswalkers', 'Instants', 'Sorceries', 'Artifacts', 'Enchantments', 'Battles', 'Lands'],
    land: ['Nonland', 'Lands'],
    rarity: ['Mythic', 'Rare', 'Uncommon', 'Common'],
  };
  const base = UNSECTIONED.includes(sort) ? [''] : all[sort] ?? [];
  return applySectionOrder([...base, ...present.filter((p) => !base.includes(p))], order);
}

function toPockets(items: SearchItem[], b: BinderLayoutInput): Pocket[] {
  const out: Pocket[] = [];
  for (const { item, section } of sortBinder(items, b.sort, b.sectionOrder)) {
    if (b.stackCopies) out.push({ item, quantity: item.entry.quantity, section });
    else for (let k = 0; k < item.entry.quantity; k++) out.push({ item, quantity: 1, section });
  }
  return out;
}

function sectionInfo(pages: BinderPage[], per: number): SectionInfo[] {
  const out: SectionInfo[] = [];
  pages.forEach((p, i) => {
    for (const sec of p.sections) if (!out.some((o) => o.label === sec)) out.push({ label: sec, firstPage: i + 1, pages: 0, used: 0, capacity: 0 });
    for (const sec of p.sections) {
      const info = out.find((o) => o.label === sec)!;
      info.pages += 1;
      if (p.sections.length === 1) info.capacity += per;
    }
    for (const k of p.pockets) {
      const info = out.find((o) => o.label === k.section);
      if (info) info.used += 1;
    }
  });
  return out;
}

/**
 * Plans a fixed binder: the pages are divided evenly among the sections (40 pages over 8 colors = 5
 * each; leftover pages go to the first sections). `plan` is null when there are more sections than pages.
 * Each section's page count can be changed afterwards (see withSectionPages).
 */
export function planBinder(items: SearchItem[], b: BinderLayoutInput, now = Date.now()): { plan: BinderPlan | null; neededPages: number; totalPages: number } {
  const totalPages = Math.max(0, b.sheets * 2);
  const pockets = toPockets(items, b);
  const labels = sectionsFor(b.sort, [...new Set(pockets.map((p) => p.section))], b.sectionOrder);
  const neededPages = labels.length;
  if (!totalPages || neededPages > totalPages) return { plan: null, neededPages, totalPages };
  const each = Math.floor(totalPages / labels.length);
  const extra = totalPages - each * labels.length;
  return {
    plan: { sort: b.sort, cols: b.cols, rows: b.rows, sheets: b.sheets, stackCopies: b.stackCopies, sections: labels.map((label, i) => ({ label, pages: each + (i < extra ? 1 : 0) })), at: now },
    neededPages,
    totalPages,
  };
}

/**
 * Gives one section a different number of pages, taking them from (or giving them to) the sections after
 * it, last first, so the total stays the binder's page count. Every section keeps at least one page.
 */
export function withSectionPages(plan: BinderPlan, label: string, pages: number): BinderPlan {
  const sections = plan.sections.map((s) => ({ ...s }));
  const i = sections.findIndex((s) => s.label === label);
  if (i < 0) return plan;
  const total = sections.reduce((t, s) => t + s.pages, 0);
  const others = sections.length - 1;
  const target = Math.max(1, Math.min(total - others, Math.round(pages)));
  let diff = target - sections[i].pages;
  sections[i].pages = target;
  const order = [...sections.keys()].filter((k) => k !== i).reverse();
  for (const k of order) {
    if (diff === 0) break;
    if (diff > 0) {
      const take = Math.min(diff, sections[k].pages - 1);
      sections[k].pages -= take;
      diff -= take;
    } else {
      sections[k].pages -= diff;
      diff = 0;
    }
  }
  return { ...plan, sections };
}

/** The plan still fits the binder as it's set up now. */
export function planMatches(plan: BinderPlan | undefined, b: BinderLayoutInput): plan is BinderPlan {
  return Boolean(plan && plan.sort === b.sort && plan.cols === b.cols && plan.rows === b.rows && plan.sheets === b.sheets && plan.stackCopies === b.stackCopies);
}

/** Lays the cards out in pages: packed with sections (ring binders) or in each section's planned pages (fixed binders). */
export function layoutBinder(items: SearchItem[], b: BinderLayoutInput): BinderLayoutResult {
  const per = Math.max(1, b.cols * b.rows);
  const pockets = toPockets(items, b);
  if (b.type === 'fixed' && planMatches(b.plan, b)) {
    const pages: BinderPage[] = [];
    const overflow: Pocket[] = [];
    const sections: SectionInfo[] = [];
    for (const sec of b.plan.sections) {
      const mine = pockets.filter((p) => p.section === sec.label);
      const firstPage = pages.length + 1;
      for (let k = 0; k < sec.pages; k++) pages.push({ pockets: mine.slice(k * per, (k + 1) * per), sections: [sec.label] });
      overflow.push(...mine.slice(sec.pages * per));
      sections.push({ label: sec.label, firstPage, pages: sec.pages, used: Math.min(mine.length, sec.pages * per), capacity: sec.pages * per });
    }
    const planned = new Set(b.plan.sections.map((x) => x.label));
    overflow.push(...pockets.filter((p) => !planned.has(p.section)));
    // Pages the plan didn't use stay empty at the back.
    while (pages.length < b.sheets * 2) pages.push({ pockets: [], sections: [] });
    return { pages, sections, overflow, needsPlan: false };
  }
  const pages: BinderPage[] = [];
  let page: BinderPage | null = null;
  const sectioned = (b.type === 'fixed' || b.sectionPages) && !UNSECTIONED.includes(b.sort);
  for (const pocket of pockets) {
    const newSection = page && page.sections[page.sections.length - 1] !== pocket.section;
    if (!page || page.pockets.length >= per || (sectioned && newSection)) {
      page = { pockets: [], sections: [] };
      pages.push(page);
    }
    if (page.sections[page.sections.length - 1] !== pocket.section) page.sections.push(pocket.section);
    page.pockets.push(pocket);
  }
  return { pages, sections: sectionInfo(pages, per), overflow: [], needsPlan: b.type === 'fixed' };
}

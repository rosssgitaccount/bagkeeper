// Fixed pocket positions for binder cards. A card keeps its pocket until it leaves the binder; taking a
// card out leaves a hole, and a card coming in fills a hole (in its own section first) instead of
// shifting anything. The sort is only used to lay out a binder from scratch ("Re-arrange").
import type { BinderDef } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { layoutBinder, planMatches, sectionOf, sortBinder, type BinderPage, type Pocket } from './binderPages';

export function perPage(b: Pick<BinderDef, 'cols' | 'rows'>): number {
  return Math.max(1, b.cols * b.rows);
}

/** Pockets the binder has (0 = no limit known: a ring binder without a sheet count). */
export function capacityOf(b: Pick<BinderDef, 'cols' | 'rows' | 'sheets'>): number {
  return b.sheets > 0 ? b.sheets * 2 * perPage(b) : 0;
}

/** Pockets an entry takes: one per copy, or one for the stack. */
export function pocketsFor(item: SearchItem, b: Pick<BinderDef, 'stackCopies'>): number {
  return b.stackCopies ? 1 : Math.max(0, item.entry.quantity);
}

/** Lays every card out from scratch in sort order (used for a new layout and for Re-arrange). */
export function arrangeAll(items: SearchItem[], b: BinderDef): Map<string, number[]> {
  const per = perPage(b);
  const out = new Map<string, number[]>();
  const add = (id: string, slot: number) => out.set(id, [...(out.get(id) ?? []), slot]);
  const layout = layoutBinder(items, b);
  const used = new Set<number>();
  layout.pages.forEach((page, p) =>
    page.pockets.forEach((pocket, k) => {
      if (!pocket) return;
      add(pocket.item.entry.id, p * per + k);
      used.add(p * per + k);
    }),
  );
  // Cards that outgrew their section's pages go into the first free pockets elsewhere, then past the end.
  const cap = capacityOf(b);
  let s = 0;
  for (const pocket of layout.overflow) {
    while (used.has(s) && (!cap || s < cap)) s++;
    if (cap && s >= cap) s = Math.max(cap, ...[...used].map((x) => x + 1));
    add(pocket.item.entry.id, s);
    used.add(s);
  }
  return out;
}

/** Pockets a section should use first: its planned pages (fixed binders) or the pages it already has cards on. */
function sectionSlots(section: string, b: BinderDef, placed: Map<number, string>): number[] {
  const per = perPage(b);
  const pages: number[] = [];
  if (b.type === 'fixed' && planMatches(b.plan, b)) {
    let first = 0;
    for (const s of b.plan.sections) {
      if (s.label === section) for (let k = 0; k < s.pages; k++) pages.push(first + k);
      first += s.pages;
    }
  } else {
    for (const [slot, sec] of placed) if (sec === section && !pages.includes(Math.floor(slot / per))) pages.push(Math.floor(slot / per));
    pages.sort((x, y) => x - y);
  }
  return pages.flatMap((p) => Array.from({ length: per }, (_, k) => p * per + k));
}

/**
 * Keeps existing pockets and gives pockets to cards that need them: first a hole in the card's own
 * section, then any hole, then the next pocket after the last card. A stack that shrank gives up its
 * last pockets. Returns only the entries whose pockets change. With no pockets saved at all yet, the
 * binder is laid out from scratch in sort order.
 */
export function fillPockets(items: SearchItem[], b: BinderDef): Map<string, number[]> {
  if (items.length && !items.some((i) => i.entry.binderSlots?.length)) return arrangeAll(items, b);
  const placed = new Map<number, string>();
  const result = new Map<string, number[]>();
  const keep = new Map<string, number[]>();
  // Keep what's there (a pocket claimed twice, e.g. by two devices, goes to the first claimant).
  for (const item of items) {
    const want = pocketsFor(item, b);
    const own: number[] = [];
    for (const s of item.entry.binderSlots ?? []) {
      if (own.length >= want || placed.has(s) || !Number.isInteger(s) || s < 0) continue;
      own.push(s);
      placed.set(s, sectionOf(item, b.sort).label);
    }
    keep.set(item.entry.id, own);
  }
  const cap = capacityOf(b);
  const free = (s: number) => !placed.has(s) && (!cap || s < cap);
  for (const { item, section } of sortBinder(items, b.sort, b.sectionOrder)) {
    const own = keep.get(item.entry.id)!;
    const want = pocketsFor(item, b);
    const before = item.entry.binderSlots ?? [];
    while (own.length < want) {
      const mine = sectionSlots(section, b, placed);
      let slot = mine.find(free);
      // Ring binder, section with no pages yet: start it on a new page at the back instead of
      // squeezing it into another section's gap.
      if (slot === undefined && !mine.length && b.type !== 'fixed' && section) {
        const used = [...placed.keys()];
        const start = used.length ? (Math.floor(Math.max(...used) / perPage(b)) + 1) * perPage(b) : 0;
        if (!cap || start < cap) slot = start;
      }
      if (slot === undefined) {
        const end = Math.max(cap, ...[...placed.keys()].map((s) => s + 1), 0);
        for (let s = 0; s < end; s++)
          if (free(s)) {
            slot = s;
            break;
          }
      }
      if (slot === undefined) slot = Math.max(cap, ...[...placed.keys()].map((s) => s + 1), 0);
      placed.set(slot, section);
      own.push(slot);
    }
    if (own.length !== before.length || own.some((s, k) => s !== before[k])) result.set(item.entry.id, own);
  }
  return result;
}

export type ArrangeScope = { page: number } | { section: string };

/**
 * Lays out again only one page (1-based) or one section; every other card stays in its pocket. The
 * cards are put in sort order into the pockets they and the gaps around them take up (the page, or
 * the section's pages), first pocket first, so gaps close up at the end. Returns only the entries
 * whose pockets change.
 */
export function arrangePart(items: SearchItem[], b: BinderDef, scope: ArrangeScope): Map<string, number[]> {
  const per = perPage(b);
  const current = new Map<string, number[]>();
  const holder = new Map<number, string>();
  const placed = new Map<number, string>();
  for (const item of items) {
    const slots = (item.entry.binderSlots ?? []).slice(0, pocketsFor(item, b));
    current.set(item.entry.id, slots);
    for (const s of slots)
      if (!holder.has(s)) {
        holder.set(s, item.entry.id);
        placed.set(s, sectionOf(item, b.sort).label);
      }
  }
  let region: number[];
  let moving: { id: string; slot: number }[];
  if ('page' in scope) {
    const first = (scope.page - 1) * per;
    region = Array.from({ length: per }, (_, k) => first + k);
    moving = region.filter((s) => holder.has(s)).map((s) => ({ id: holder.get(s)!, slot: s }));
  } else {
    region = sectionSlots(scope.section, b, placed);
    moving = items
      .filter((i) => sectionOf(i, b.sort).label === scope.section)
      .flatMap((i) => current.get(i.entry.id)!.filter((s) => holder.get(s) === i.entry.id).map((s) => ({ id: i.entry.id, slot: s })));
  }
  if (!moving.length) return new Map();
  const movingSlots = new Set(moving.map((m) => m.slot));
  const targets = [...new Set([...region, ...movingSlots])].filter((s) => !holder.has(s) || movingSlots.has(s)).sort((x, y) => x - y);
  const order = new Map(sortBinder(items, b.sort, b.sectionOrder).map((x, k) => [x.item.entry.id, k]));
  moving.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0) || x.slot - y.slot);
  const next = new Map<string, number[]>();
  for (const m of moving) next.set(m.id, (next.get(m.id) ?? current.get(m.id)!).filter((s) => s !== m.slot));
  moving.forEach((m, k) => next.get(m.id)!.push(targets[k]));
  const result = new Map<string, number[]>();
  for (const [id, slots] of next) {
    const sorted = [...slots].sort((x, y) => x - y);
    const before = current.get(id)!;
    if (sorted.length !== before.length || sorted.some((s, k) => s !== before[k])) result.set(id, sorted);
  }
  return result;
}

/**
 * Moves the card in pocket `from` to pocket `to` (0-based). An empty target just takes it; a full one
 * swaps the two cards. Returns the entries whose pockets change (empty when nothing moves).
 */
export function movePocket(items: SearchItem[], b: BinderDef, from: number, to: number): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (from === to || to < 0 || !Number.isInteger(to)) return out;
  const cap = capacityOf(b);
  if (cap && to >= cap) return out;
  const slotsOf = (i: SearchItem) => (i.entry.binderSlots ?? []).slice(0, pocketsFor(i, b));
  const mover = items.find((i) => slotsOf(i).includes(from));
  if (!mover) return out;
  const other = items.find((i) => i !== mover && slotsOf(i).includes(to));
  const moved = slotsOf(mover).map((s) => (s === from ? to : s === to ? from : s));
  out.set(mover.entry.id, moved);
  if (other) out.set(other.entry.id, slotsOf(other).map((s) => (s === to ? from : s)));
  return out;
}

export interface SlotLayout {
  pages: BinderPage[];
  /** Cards in pockets past the end of the binder (it's full). */
  overflow: Pocket[];
}

/** Pages as the cards actually sit in them (empty pockets stay empty). */
export function pagesFromSlots(items: SearchItem[], b: BinderDef): SlotLayout {
  const per = perPage(b);
  const cap = capacityOf(b);
  const bySlot = new Map<number, Pocket>();
  for (const item of items) {
    const section = sectionOf(item, b.sort).label;
    const slots = (item.entry.binderSlots ?? []).slice(0, pocketsFor(item, b));
    for (const s of slots) bySlot.set(s, { item, quantity: b.stackCopies ? item.entry.quantity : 1, section });
  }
  const overflow = [...bySlot].filter(([s]) => cap && s >= cap).map(([, p]) => p);
  const last = Math.max(-1, ...[...bySlot.keys()].filter((s) => !cap || s < cap));
  const pageCount = Math.max(b.type === 'fixed' && cap ? cap / per : 0, Math.ceil((last + 1) / per));
  const pages: BinderPage[] = [];
  for (let p = 0; p < pageCount; p++) {
    const pockets: Pocket[] = [];
    const sections: string[] = [];
    for (let k = 0; k < per; k++) {
      const pocket = bySlot.get(p * per + k);
      if (!pocket) continue;
      pockets[k] = pocket;
      if (!sections.includes(pocket.section)) sections.push(pocket.section);
    }
    // Planned sections name their pages even while empty.
    if (!sections.length && b.type === 'fixed' && planMatches(b.plan, b)) {
      let first = 0;
      for (const s of b.plan.sections) {
        if (p >= first && p < first + s.pages) sections.push(s.label);
        first += s.pages;
      }
    }
    pages.push({ pockets, sections });
  }
  return { pages, overflow };
}

/** "page 3, pocket 5" for a 0-based pocket index. */
export function describeSlot(slot: number, b: Pick<BinderDef, 'cols' | 'rows'>): string {
  const per = perPage(b);
  return `page ${Math.floor(slot / per) + 1}, pocket ${(slot % per) + 1}`;
}

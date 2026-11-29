import type { SlotBag } from './model';

export type FillStatus = 'empty' | 'low' | 'ok' | 'nearlyFull' | 'full';

export interface Thresholds {
  /** Percent of capacity below which a bag is "low". */
  lowPct: number;
  /** Percent of capacity at or above which a bag is "nearly full". */
  nearlyFullPct: number;
  /** Count cards pulled to a deck as still occupying their original bag. */
  countPulledAsInBag: boolean;
}

export const DEFAULT_THRESHOLDS: Thresholds = { lowPct: 30, nearlyFullPct: 90, countPulledAsInBag: true };

/** Cards that count toward the fill level of a bag. */
export function countedCards(bag: Pick<SlotBag, 'physical' | 'reserved'>, t: Thresholds): number {
  return bag.physical + (t.countPulledAsInBag ? bag.reserved : 0);
}

/**
 * Fill status of a bag:
 *  - empty: 0 counted cards
 *  - low: below lowPct of capacity
 *  - nearlyFull: at or above nearlyFullPct
 *  - full: at or above capacity
 */
export function fillStatus(bag: Pick<SlotBag, 'physical' | 'reserved' | 'capacity'>, t: Thresholds): FillStatus {
  const counted = countedCards(bag, t);
  if (counted <= 0) return 'empty';
  const cap = Math.max(1, bag.capacity);
  if (counted >= cap) return 'full';
  const pct = (counted / cap) * 100;
  if (pct >= t.nearlyFullPct) return 'nearlyFull';
  if (pct < t.lowPct) return 'low';
  return 'ok';
}

export function isLow(bag: Pick<SlotBag, 'physical' | 'reserved' | 'capacity'>, t: Thresholds): boolean {
  return fillStatus(bag, t) === 'low';
}

/** Fractions for the fill bar: physical cards and the lighter "reserved by pulled deck" segment. */
export function fillSegments(bag: Pick<SlotBag, 'physical' | 'reserved' | 'capacity'>): { physical: number; reserved: number } {
  const cap = Math.max(1, bag.capacity);
  const physical = Math.min(1, bag.physical / cap);
  const reserved = Math.min(1 - physical, bag.reserved / cap);
  return { physical, reserved };
}

export interface HealthSummary {
  total: number;
  empty: number;
  low: number;
  ok: number;
  nearlyFull: number;
  full: number;
  lowBagIds: string[];
  emptyBagIds: string[];
  /** Open bags with room. */
  withSpace: number;
  freeSpace: number;
}

export function summarizeHealth(bags: SlotBag[], t: Thresholds): HealthSummary {
  const s: HealthSummary = { total: bags.length, empty: 0, low: 0, ok: 0, nearlyFull: 0, full: 0, lowBagIds: [], emptyBagIds: [], withSpace: 0, freeSpace: 0 };
  for (const bag of bags) {
    const st = fillStatus(bag, t);
    s[st] += 1;
    if (st === 'low') s.lowBagIds.push(bag.id);
    if (st === 'empty') s.emptyBagIds.push(bag.id);
    const free = Math.max(0, bag.capacity - bag.physical - bag.reserved);
    if (bag.status === 'open' && free > 0) {
      s.withSpace += 1;
      s.freeSpace += free;
    }
  }
  return s;
}

/** Bags whose status changed from not-low to low between two snapshots (for the "is low" toast). */
export function newlyLowBags(before: Map<string, SlotBag>, after: SlotBag[], t: Thresholds): SlotBag[] {
  return after.filter((bag) => {
    const prev = before.get(bag.id);
    if (!prev) return false;
    return !isLow(prev, t) && isLow(bag, t) && countedCards(bag, t) < countedCards(prev, t);
  });
}

// Price changes of the cards you own, from the price history kept in the card cache.
import type { CachedCard, Entry, Finish, PricePoint } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { unitPrice, usdPrice, type PriceContext } from '../lib/format';
import { isBinderWorthy } from '../storage/binder';

/**
 * The prices to compare against: the newest point at or before `cutoff`, or (when the history doesn't
 * go back that far) the oldest one. Null when there is no history yet.
 */
export function baselinePoint(card: CachedCard | undefined, cutoff: number): PricePoint | null {
  const history = card?.priceHistory;
  if (!history?.length) return null;
  let best: PricePoint | null = null;
  for (const p of history) if (p.at <= cutoff) best = p;
  return best ?? history[0];
}

export interface PriceChange {
  key: string;
  card: CachedCard;
  finish: Finish;
  name: string;
  quantity: number;
  /** Unit prices in the display currency. */
  now: number;
  then: number;
  thenAt: number;
  /** now − then, per copy. */
  change: number;
  /** change / then (Infinity when it used to have no value). */
  pct: number;
  items: SearchItem[];
}

/** One row per printing + finish you own whose price changed since the baseline. */
export function priceChanges(items: SearchItem[], ctx: PriceContext, cutoff: number): PriceChange[] {
  const groups = new Map<string, PriceChange>();
  for (const item of items) {
    const card = item.card;
    if (!card) continue;
    const key = `${card.id}|${item.entry.finish}`;
    const g = groups.get(key);
    if (g) {
      g.quantity += item.entry.quantity;
      g.items.push(item);
      continue;
    }
    const base = baselinePoint(card, cutoff);
    if (!base) continue;
    const now = unitPrice(card, item.entry.finish, ctx);
    const then = unitPrice({ ...card, prices: base.prices }, item.entry.finish, ctx);
    if (now == null || then == null) continue;
    const change = Math.round((now - then) * 100) / 100;
    groups.set(key, {
      key,
      card,
      finish: item.entry.finish,
      name: card.name,
      quantity: item.entry.quantity,
      now,
      then,
      thenAt: base.at,
      change,
      pct: then > 0 ? change / then : change > 0 ? Infinity : 0,
      items: [item],
    });
  }
  return [...groups.values()].filter((g) => g.change !== 0);
}

export interface BinderAlerts {
  /** Entry ids in bags / the Inbox now worth more than the binder amount. */
  toBinder: Set<string>;
  /** Entry ids in the Binder now worth the binder amount or less. */
  outOfBinder: Set<string>;
}

export function binderAlerts(entries: Entry[], cards: Map<string, CachedCard>, threshold: number): BinderAlerts {
  const toBinder = new Set<string>();
  const outOfBinder = new Set<string>();
  if (!(threshold > 0)) return { toBinder, outOfBinder };
  for (const e of entries) {
    const card = cards.get(e.scryfallId);
    if ((e.locationType === 'bag' || e.locationType === 'inbox') && isBinderWorthy(card, e.finish, threshold)) toBinder.add(e.id);
    if (e.locationType === 'binder') {
      const p = usdPrice(card, e.finish);
      if (p != null && p <= threshold) outOfBinder.add(e.id);
    }
  }
  return { toBinder, outOfBinder };
}

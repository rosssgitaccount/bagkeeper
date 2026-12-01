// How long a card's price has stayed on its side of the binder amount, so a one-day spike (or dip)
// doesn't send cards in and out of the binder. Uses the daily TCGplayer prices (trends file, ~30 days),
// falling back to the prices saved on this device.
import type { CachedCard, Finish } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { usdPrice } from '../lib/format';
import { binderBelowThreshold, binderCandidates } from '../storage/binder';
import { trendSeries, type TrendFile } from './trends';

const DAY = 24 * 60 * 60 * 1000;

export interface PriceHold {
  /** Now worth more than the amount (true) or the amount or less (false). */
  above: boolean;
  /** Whole days it has been on that side; null when there's no history to tell. */
  days: number | null;
  /** True when that's as far back as the data goes (it's been at least `days`). */
  atLeast: boolean;
}

/** How long the card has been above (or at/below) the binder amount, up to now. */
export function priceHold(card: CachedCard | undefined, finish: Finish, threshold: number, trends: TrendFile | null, now = Date.now()): PriceHold | null {
  const current = usdPrice(card, finish);
  if (!card || current == null || !(threshold > 0)) return null;
  const above = current > threshold;
  const holds = (v: number) => (v > threshold) === above;

  const series = trendSeries(trends, card.id, finish);
  if (trends && series) {
    const last = series.length - 1;
    const latest = series[last];
    // The newest daily price disagrees with today's price: it only just crossed.
    if (latest == null || !holds(latest)) return { above, days: 0, atLeast: false };
    // Days = how many daily prices in a row (ending with the newest) were on this side.
    let k = last;
    while (k > 0 && series[k - 1] != null && holds(series[k - 1]!)) k--;
    return { above, days: last - k + 1, atLeast: k === 0 || series[k - 1] == null };
  }
  // Not in the trends file: that printing was worth under its minimum (e.g. $1) all month.
  if (trends && !above && threshold >= trends.minUsd) return { above, days: trends.days, atLeast: true };

  // Prices saved on this device.
  const history = [...(card.priceHistory ?? [])].sort((a, b) => a.at - b.at);
  if (history.length) {
    let start: number | null = null;
    let all = true;
    for (let k = history.length - 1; k >= 0; k--) {
      const p = usdPrice({ ...card, prices: history[k].prices }, finish);
      if (p == null) continue;
      if (!holds(p)) {
        all = false;
        break;
      }
      start = history[k].at;
    }
    if (start == null) return { above, days: 0, atLeast: false };
    return { above, days: Math.max(0, Math.floor((now - start) / DAY)), atLeast: all };
  }
  return { above, days: null, atLeast: false };
}

/** Whether a price has held long enough to act on (unknown history and a 0-day setting always count). */
export function hasHeld(hold: PriceHold | null, holdDays: number): boolean {
  if (!(holdDays > 0) || !hold || hold.days == null) return true;
  return hold.days >= holdDays;
}

/** "over $5.00 for 12 days", "over $5.00 for 30+ days", "over $5.00 since today". */
export function describeHold(hold: PriceHold | null, threshold: number): string {
  if (!hold || hold.days == null) return '';
  const side = hold.above ? `over $${threshold.toFixed(2)}` : `$${threshold.toFixed(2)} or less`;
  if (hold.days === 0) return `${side} since today`;
  return `${side} for ${hold.days}${hold.atLeast ? '+' : ''} day${hold.days === 1 && !hold.atLeast ? '' : 's'}`;
}

export interface BinderAdvice {
  /** Over the amount, still in bags or the Inbox, and the price has held: put these in the binder. */
  toBinder: SearchItem[];
  /** Over the amount but only recently: wait and see. */
  toBinderWaiting: SearchItem[];
  /** In a binder, at the amount or less, and it has stayed there: these can come out. */
  outOfBinder: SearchItem[];
  outOfBinderWaiting: SearchItem[];
  holds: Map<string, PriceHold | null>;
}

/** The binder suggestions, split by whether the price has held for `holdDays`. */
export function binderAdvice(items: SearchItem[], threshold: number, holdDays: number, trends: TrendFile | null, now = Date.now()): BinderAdvice {
  const holds = new Map<string, PriceHold | null>();
  const split = (list: SearchItem[]) => {
    const ready: SearchItem[] = [];
    const waiting: SearchItem[] = [];
    for (const i of list) {
      const h = priceHold(i.card, i.entry.finish, threshold, trends, now);
      holds.set(i.entry.id, h);
      (hasHeld(h, holdDays) ? ready : waiting).push(i);
    }
    return [ready, waiting] as const;
  };
  const [toBinder, toBinderWaiting] = split(binderCandidates(items, threshold));
  const [outOfBinder, outOfBinderWaiting] = split(binderBelowThreshold(items, threshold));
  return { toBinder, toBinderWaiting, outOfBinder, outOfBinderWaiting, holds };
}

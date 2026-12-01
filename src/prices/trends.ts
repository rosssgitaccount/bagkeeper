// TCGplayer price trends: the last weeks of daily prices for every printing worth watching, published
// with the site by scripts/fetch-price-trends.mjs (from MTGJSON). Unlike the price history kept on this
// device, this is there from day one: you can see that a card went up over the last few days even if
// the app wasn't open then.
import { useEffect, useState } from 'react';
import { getMeta, setMeta } from '../db/db';
import type { CachedCard, Finish } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { unitPrice, usdPrice, type PriceContext } from '../lib/format';
import type { PriceChange } from './changes';

export interface TrendFile {
  v: 1;
  source: string;
  /** Last day in the series (YYYY-MM-DD). */
  end: string;
  /** Number of daily values in every series (the last one is `end`). */
  days: number;
  minUsd: number;
  /** Scryfall id → series per finish (n = normal, f = foil, e = etched), encoded by encodeSeries. */
  cards: Record<string, { n?: string; f?: string; e?: string }>;
}

const FINISH_KEY: Record<Finish, 'n' | 'f' | 'e'> = { nonfoil: 'n', foil: 'f', etched: 'e' };

/** Undoes the script's encoding: cents, first value in full, then day-to-day changes. USD per day, null before the first known price. */
export function decodeSeries(text: string, days: number): (number | null)[] {
  const parts = text ? text.split(',') : [];
  const out: (number | null)[] = [];
  let prev: number | null = null;
  for (let k = 0; k < days; k++) {
    const p = parts[k] ?? '';
    if (prev == null) prev = p === '' ? null : Number(p);
    else if (p !== '') prev += Number(p);
    out.push(prev == null ? null : prev / 100);
  }
  return out;
}

/** The day of index k in the file's series. */
export function trendDate(file: Pick<TrendFile, 'end' | 'days'>, k: number): Date {
  const end = new Date(`${file.end}T12:00:00Z`);
  return new Date(end.getTime() - (file.days - 1 - k) * 86400000);
}

/** Daily TCGplayer prices (USD) for one printing and finish, or null when it isn't in the file. */
export function trendSeries(file: TrendFile | null, scryfallId: string, finish: Finish): (number | null)[] | null {
  const text = file?.cards[scryfallId]?.[FINISH_KEY[finish]];
  return text == null ? null : decodeSeries(text, file!.days);
}

/** USD → the display currency for this card (EUR follows the card's own EUR/USD ratio). */
function currencyFactor(card: CachedCard, finish: Finish, ctx: PriceContext): number | null {
  if (ctx.currency === 'USD') return 1;
  if (ctx.currency === 'CAD') return ctx.cadMultiplier;
  const usd = usdPrice(card, finish);
  const shown = unitPrice(card, finish, ctx);
  return usd && shown ? shown / usd : null;
}

export interface TrendChange extends PriceChange {
  /** The series (display currency) from `daysBack` days ago to the latest day, for a small graph. */
  series: (number | null)[];
}

/**
 * One row per printing + finish you own, comparing the TCGplayer price `daysBack` days before the last
 * day in the file with the last day. Cards without a known price at both ends are left out.
 */
export function trendChanges(items: SearchItem[], file: TrendFile | null, ctx: PriceContext, daysBack: number): TrendChange[] {
  if (!file) return [];
  const back = Math.max(1, Math.min(file.days - 1, daysBack));
  const groups = new Map<string, TrendChange>();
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
    const full = trendSeries(file, card.id, item.entry.finish);
    if (!full) continue;
    const factor = currencyFactor(card, item.entry.finish, ctx);
    if (factor == null) continue;
    const series = full.slice(full.length - 1 - back).map((v) => (v == null ? null : Math.round(v * factor * 100) / 100));
    const then = series[0];
    const now = series[series.length - 1];
    if (then == null || now == null) continue;
    const change = Math.round((now - then) * 100) / 100;
    if (change === 0) continue;
    groups.set(key, {
      key,
      card,
      finish: item.entry.finish,
      name: card.name,
      quantity: item.entry.quantity,
      now,
      then,
      thenAt: trendDate(file, file.days - 1 - back).getTime(),
      change,
      pct: then > 0 ? change / then : Infinity,
      items: [item],
      series,
    });
  }
  return [...groups.values()];
}

export interface ValuePoint {
  /** Midday UTC of that day, or now for the "today" point. */
  at: number;
  value: number;
}

/**
 * What the cards you own now were worth on each day of the trends file (display currency), plus a
 * final point for today's prices when the file ends before today. Printings not in the file (worth
 * under its minimum all month) count at today's price every day.
 */
export function collectionValueSeries(items: SearchItem[], file: TrendFile | null, ctx: PriceContext, now = Date.now()): ValuePoint[] {
  if (!file) return [];
  const usdTotals = new Array<number>(file.days).fill(0);
  let usdNow = 0;
  let shownNow = 0;
  const cache = new Map<string, (number | null)[] | null>();
  for (const item of items) {
    const q = item.entry.quantity;
    const cur = usdPrice(item.card, item.entry.finish) ?? 0;
    usdNow += cur * q;
    shownNow += (unitPrice(item.card, item.entry.finish, ctx) ?? 0) * q;
    const key = `${item.entry.scryfallId}|${item.entry.finish}`;
    if (!cache.has(key)) cache.set(key, trendSeries(file, item.entry.scryfallId, item.entry.finish));
    const series = cache.get(key);
    const firstKnown = series?.find((v) => v != null) ?? cur;
    for (let k = 0; k < file.days; k++) usdTotals[k] += (series?.[k] ?? (series ? firstKnown : cur)) * q;
  }
  // USD → display currency (EUR follows the collection's own EUR/USD ratio today).
  const factor = ctx.currency === 'USD' ? 1 : ctx.currency === 'CAD' ? ctx.cadMultiplier : usdNow > 0 ? shownNow / usdNow : 1;
  const points = usdTotals.map((v, k) => ({ at: trendDate(file, k).getTime(), value: Math.round(v * factor * 100) / 100 }));
  const today = new Date(now).toISOString().slice(0, 10);
  if (file.end < today) points.push({ at: now, value: Math.round(shownNow * 100) / 100 });
  return points;
}

const META_KEY = 'priceTrends';
let session: Promise<TrendFile | null> | null = null;

async function fetchTrends(): Promise<TrendFile | null> {
  const res = await fetch(`${import.meta.env.BASE_URL}prices/trends.json`, { cache: 'no-cache' });
  if (!res.ok) return null;
  const data = (await res.json()) as TrendFile;
  if (data?.v !== 1 || !data.cards || !data.days) return null;
  await setMeta(META_KEY, data);
  return data;
}

/** The trends file: the copy saved on this device straight away, then the published one (once per session). */
export function usePriceTrends(): { data: TrendFile | null; loading: boolean; failed: boolean } {
  const [data, setData] = useState<TrendFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void getMeta<TrendFile | null>(META_KEY, null).then((cached) => alive && cached && setData((d) => d ?? cached));
    session ??= fetchTrends().catch(() => null);
    void session.then((fresh) => {
      if (!alive) return;
      if (fresh) setData(fresh);
      else {
        setFailed(true);
        session = null;
      }
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);
  return { data, loading, failed };
}

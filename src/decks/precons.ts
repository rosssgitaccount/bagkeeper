// Preconstructed decks (Commander precons, Archenemy, Planechase, Duel Decks, …) from the weekly
// snapshot built by scripts/fetch-precons.mjs (MTGJSON), and how much of each you own: the exact
// printings (to put the real product back together) and any printing of each card.
import { useEffect, useState } from 'react';
import { getMeta, setMeta } from '../db/db';
import type { CachedCard, Entry } from '../db/types';
import { nameKey } from '../lib/text';
import { isBasicLand } from '../pull/match';
import type { OwnedCard } from './owned';

/** m = main deck, c = commander, s = sideboard, x = schemes / planes. */
export type PreconBoard = 'm' | 'c' | 's' | 'x';
/** [count, index into names, Scryfall id, board, foil (1) or absent] */
export type PreconCardRow = [number, number, string, PreconBoard, 1?];

export interface Precon {
  /** MTGJSON file name, unique. */
  id: string;
  name: string;
  /** Set code of the product (e.g. E01, C17). */
  code: string;
  /** "Commander Deck", "Archenemy Deck", … */
  type: string;
  date?: string;
  cards: PreconCardRow[];
}

export interface PreconFile {
  v: 1;
  fetchedAt: number;
  source: string;
  names: string[];
  decks: Precon[];
}

export interface PreconLine {
  board: PreconBoard;
  name: string;
  scryfallId: string;
  quantity: number;
  foil: boolean;
  basic: boolean;
  /** Copies of this exact printing you have for this line. */
  exact: number;
  /** Copies of the card (any printing) you have for this line, exact ones included. */
  any: number;
  counted: boolean;
}

export interface PreconScore {
  total: number;
  exact: number;
  any: number;
  /** 0..1 */
  exactPct: number;
  anyPct: number;
  lines: PreconLine[];
}

export interface PreconOptions {
  /** Count basic lands (left out by default: everyone has them). */
  basics: boolean;
  /** Count schemes and planes (Archenemy / Planechase). */
  extras: boolean;
}

/** Copies you own per printing (cards out in a pull list or deck don't count). */
export function ownedByPrinting(entries: Entry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    if (e.locationType === 'out' || e.quantity <= 0) continue;
    out.set(e.scryfallId, (out.get(e.scryfallId) ?? 0) + e.quantity);
  }
  return out;
}

/**
 * How much of a precon you own. Copies are shared out line by line, so two lines of the same card
 * never count the same copy twice.
 */
export function scorePrecon(deck: Precon, names: string[], byPrinting: Map<string, number>, byName: Map<string, OwnedCard>, opts: PreconOptions): PreconScore {
  const usedExact = new Map<string, number>();
  const usedAny = new Map<string, number>();
  const lines: PreconLine[] = [];
  for (const [quantity, n, sid, board, foil] of deck.cards) {
    const name = names[n] ?? '?';
    const key = nameKey(name);
    const exactLeft = (byPrinting.get(sid) ?? 0) - (usedExact.get(sid) ?? 0);
    const exact = Math.max(0, Math.min(quantity, exactLeft));
    usedExact.set(sid, (usedExact.get(sid) ?? 0) + exact);
    const anyLeft = (byName.get(key)?.quantity ?? 0) - (usedAny.get(key) ?? 0);
    const any = Math.max(exact, Math.min(quantity, Math.max(0, anyLeft)));
    usedAny.set(key, (usedAny.get(key) ?? 0) + any);
    const basic = isBasicLand(name);
    lines.push({ board, name, scryfallId: sid, quantity, foil: foil === 1, basic, exact, any, counted: !(basic && !opts.basics) && !(board === 'x' && !opts.extras) });
  }
  let total = 0;
  let exact = 0;
  let any = 0;
  for (const l of lines) {
    if (!l.counted) continue;
    total += l.quantity;
    exact += l.exact;
    any += l.any;
  }
  return { total, exact, any, exactPct: total ? exact / total : 0, anyPct: total ? any / total : 0, lines };
}

/** Decks of the same product (same set and kind, e.g. the four Commander 2017 decks). */
export function productKey(d: Pick<Precon, 'code' | 'type'>): string {
  return `${d.code}|${d.type}`;
}

/** A decklist for a pull list: your printing's set and number where you have the exact card. */
export function preconToText(lines: PreconLine[], cards: Map<string, CachedCard>, opts: { onlyCounted: boolean }): string {
  return lines
    .filter((l) => !opts.onlyCounted || l.counted)
    .map((l) => {
      const c = cards.get(l.scryfallId);
      return c ? `${l.quantity} ${l.name} (${c.set.toUpperCase()}) ${c.collector_number}` : `${l.quantity} ${l.name}`;
    })
    .join('\n');
}

const META_KEY = 'precons';
let session: Promise<PreconFile | null> | null = null;

async function fetchPrecons(): Promise<PreconFile | null> {
  const res = await fetch(`${import.meta.env.BASE_URL}decks/precons.json`, { cache: 'no-cache' });
  if (!res.ok) return null;
  const data = (await res.json()) as PreconFile;
  if (data?.v !== 1 || !Array.isArray(data.decks)) return null;
  await setMeta(META_KEY, data);
  return data;
}

/** The precon snapshot: the copy saved on this device straight away, then the published one (once per session). */
export function usePrecons(): { data: PreconFile | null; loading: boolean; failed: boolean } {
  const [data, setData] = useState<PreconFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void getMeta<PreconFile | null>(META_KEY, null).then((cached) => alive && cached && setData((d) => d ?? cached));
    session ??= fetchPrecons().catch(() => null);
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

/** One stack's copies moved onto a precon's printing (a stack can be split over several printings). */
export interface PrintingChange {
  entryId: string;
  name: string;
  quantity: number;
  from: { scryfallId: string; finish: Entry['finish'] };
  to: { scryfallId: string; finish: Entry['finish'] };
}

export interface PrintingPlan {
  changes: PrintingChange[];
  /** Copies already on the precon's printing. */
  matching: number;
  /** Cards the precon doesn't have (or more copies than it has): left as they are. */
  other: { entryId: string; name: string; quantity: number }[];
}

/**
 * Puts copies you own back on a precon's printings: each card the precon has (by name) gets the
 * precon's printing and finish (its foil commander foil, the rest not). Copies already right stay;
 * cards the precon doesn't have, or extra copies, are left alone.
 */
export function planPreconPrintings(deck: Precon, names: string[], stacks: { entry: Pick<Entry, 'id' | 'scryfallId' | 'finish' | 'quantity'>; name: string }[]): PrintingPlan {
  const lines = new Map<string, { sid: string; foil: boolean; left: number }[]>();
  for (const [quantity, n, sid, board, foil] of deck.cards) {
    if (board === 'x') continue;
    const key = nameKey(names[n] ?? '');
    const list = lines.get(key) ?? [];
    const same = list.find((l) => l.sid === sid && l.foil === (foil === 1));
    if (same) same.left += quantity;
    else list.push({ sid, foil: foil === 1, left: quantity });
    lines.set(key, list);
  }
  const isFoil = (f: Entry['finish']) => f !== 'nonfoil';
  const finishOf = (foil: boolean, current: Entry['finish']): Entry['finish'] => (foil ? (isFoil(current) ? current : 'foil') : 'nonfoil');
  const left = new Map(stacks.map((s) => [s.entry.id, s.entry.quantity]));
  let matching = 0;
  // Copies already on a precon printing (and finish) keep it.
  for (const s of stacks) {
    for (const l of lines.get(nameKey(s.name)) ?? []) {
      if (l.sid !== s.entry.scryfallId || l.foil !== isFoil(s.entry.finish)) continue;
      const take = Math.min(l.left, left.get(s.entry.id) ?? 0);
      l.left -= take;
      left.set(s.entry.id, (left.get(s.entry.id) ?? 0) - take);
      matching += take;
    }
  }
  const changes: PrintingChange[] = [];
  const other: PrintingPlan['other'] = [];
  for (const s of stacks) {
    let rest = left.get(s.entry.id) ?? 0;
    if (rest <= 0) continue;
    const options = [...(lines.get(nameKey(s.name)) ?? [])].sort((a, b) => Number(b.foil === isFoil(s.entry.finish)) - Number(a.foil === isFoil(s.entry.finish)));
    for (const l of options) {
      if (rest <= 0) break;
      const take = Math.min(l.left, rest);
      if (take <= 0) continue;
      l.left -= take;
      rest -= take;
      changes.push({ entryId: s.entry.id, name: s.name, quantity: take, from: { scryfallId: s.entry.scryfallId, finish: s.entry.finish }, to: { scryfallId: l.sid, finish: finishOf(l.foil, s.entry.finish) } });
    }
    if (rest > 0) other.push({ entryId: s.entry.id, name: s.name, quantity: rest });
  }
  return { changes, matching, other };
}

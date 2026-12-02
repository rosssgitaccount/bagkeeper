// Scryfall-only search terms (otag:ramp, art:dragon, artist:"rebecca guay", pow>=4, is:fullart, …):
// each is looked up once on Scryfall, and the cards it returns are matched against your collection.
import { useEffect, useState } from 'react';
import { scryfall, ScryfallError } from '../scryfall/client';

export interface ScryTermResult {
  status: 'loading' | 'done' | 'error';
  /** Card-level terms match any printing (by oracle id); printing-level ones the exact printing. */
  level: 'card' | 'printing';
  oracleIds: Set<string>;
  ids: Set<string>;
  /** How many cards Scryfall found (capped at what was fetched). */
  count: number;
  truncated: boolean;
  error?: string;
}

/** Keys (and is: values) that are about one printing, not the card: artist, art, frame, border, … */
const PRINTING_KEYS = new Set(['a', 'artist', 'art', 'atag', 'arttag', 'ft', 'flavor', 'wm', 'watermark', 'frame', 'border', 'stamp', 'game', 'year', 'date', 'st', 'in', 'cube', 'lang', 'new']);
const PRINTING_IS = new Set([
  'fullart', 'full', 'showcase', 'borderless', 'extendedart', 'extended', 'promo', 'reprint', 'firstprint', 'firstprinting', 'new', 'digital', 'oversized', 'textless', 'hires', 'colorshifted', 'etched', 'glossy', 'boosterfun', 'spotlight', 'serialized', 'stamped', 'datestamped', 'prerelease', 'playtest', 'universesbeyond', 'ub', 'retro',
]);

/** A lookup is about printings if any (non-negated) term in it is: otag:ramp artist:x matches exact printings. */
export function termLevel(query: string): 'card' | 'printing' {
  for (const m of query.matchAll(/(?:^|[\s(])(-?)([a-z]+)(!=|<=|>=|:|=|<|>)("[^"]*"|[^\s()]+)/gi)) {
    if (m[1]) continue;
    const key = m[2].toLowerCase();
    const printing = key === 'is' || key === 'not' ? PRINTING_IS.has(m[4].replace(/"/g, '').toLowerCase()) : PRINTING_KEYS.has(key);
    if (printing) return 'printing';
  }
  return 'card';
}

const MAX_PAGES = 25; // 25 × 175 cards
const TTL_MS = 30 * 60 * 1000;
const cache = new Map<string, { at: number; result: ScryTermResult }>();
const inFlight = new Map<string, Promise<ScryTermResult>>();

export async function lookupTerm(term: string): Promise<ScryTermResult> {
  const hit = cache.get(term);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.result;
  const running = inFlight.get(term);
  if (running) return running;
  const level = termLevel(term);
  const job = (async (): Promise<ScryTermResult> => {
    try {
      const cards = await scryfall.searchAll(term, { unique: level === 'printing' ? 'prints' : 'cards', order: 'name', maxPages: MAX_PAGES });
      const result: ScryTermResult = {
        status: 'done',
        level,
        oracleIds: new Set(cards.map((c) => c.oracle_id ?? '').filter(Boolean)),
        ids: new Set(cards.map((c) => c.id)),
        count: cards.length,
        truncated: cards.length >= MAX_PAGES * 175,
      };
      cache.set(term, { at: Date.now(), result });
      return result;
    } catch (err) {
      const message = err instanceof ScryfallError ? err.message : 'Couldn’t reach Scryfall';
      return { status: 'error', level, oracleIds: new Set(), ids: new Set(), count: 0, truncated: false, error: message };
    }
  })();
  inFlight.set(term, job);
  try {
    return await job;
  } finally {
    inFlight.delete(term);
  }
}

/** Looks up the Scryfall-only terms of a search (results are kept for half an hour). */
export function useScryfallTerms(terms: string[]): Map<string, ScryTermResult> {
  const key = terms.join('\u0001');
  const [results, setResults] = useState<Map<string, ScryTermResult>>(new Map());
  useEffect(() => {
    let alive = true;
    const initial = new Map<string, ScryTermResult>();
    for (const t of terms) {
      const hit = cache.get(t);
      initial.set(t, hit && Date.now() - hit.at < TTL_MS ? hit.result : { status: 'loading', level: termLevel(t), oracleIds: new Set(), ids: new Set(), count: 0, truncated: false });
    }
    setResults(initial);
    // Wait a moment while the search is still being typed.
    const timer = window.setTimeout(() => {
      for (const t of terms) {
        if (initial.get(t)?.status === 'done') continue;
        void lookupTerm(t).then((r) => alive && setResults((prev) => new Map(prev).set(t, r)));
      }
    }, 450);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return results;
}

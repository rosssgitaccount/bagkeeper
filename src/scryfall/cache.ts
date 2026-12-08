import { db, getMeta, setMeta } from '../db/db';
import type { CachedCard, PricePoint } from '../db/types';
import { normalizeName } from '../lib/text';
import { chunk, COLLECTION_BATCH, scryfall, ScryfallError, type ScryfallClient } from './client';
import type { ScryfallCard, ScryfallSet } from './types';

export const PRICE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Scryfall updates prices once a day; anything older than this is refreshed by the daily update. */
export const DAILY_PRICE_AGE_MS = 20 * 60 * 60 * 1000;
/** Prices fetched closer together than this replace each other instead of adding a history point. */
const HISTORY_GAP_MS = 12 * 60 * 60 * 1000;
const HISTORY_MAX = 120;

function hasPrice(p: CachedCard['prices'] | undefined): boolean {
  return Boolean(p && Object.values(p).some((v) => v != null && v !== ''));
}

/** Keeps the old prices as a history point when fresh ones arrive (at most one point per 12 hours). */
export function mergePriceHistory(existing: CachedCard | undefined, fresh: CachedCard): CachedCard {
  if (!existing) return fresh;
  let history: PricePoint[] = existing.priceHistory ?? [];
  if (fresh.fetchedAt - existing.fetchedAt >= HISTORY_GAP_MS && hasPrice(existing.prices)) {
    history = [...history, { at: existing.fetchedAt, prices: existing.prices }].slice(-HISTORY_MAX);
  }
  return history.length ? { ...fresh, priceHistory: history } : fresh;
}

/** Reduces a Scryfall card object to what Bagkeeper stores in its cache. */
export function toCachedCard(c: ScryfallCard, now = Date.now()): CachedCard {
  const faces = c.card_faces ?? [];
  const faceColors = faces.flatMap((f) => f.colors ?? []);
  const colors = c.colors ?? [...new Set(faceColors)];
  return {
    id: c.id,
    oracle_id: c.oracle_id,
    name: c.name,
    set: c.set,
    set_name: c.set_name,
    collector_number: c.collector_number,
    rarity: c.rarity,
    colors: sortColors(colors),
    color_identity: sortColors(c.color_identity ?? []),
    mana_cost: c.mana_cost ?? (faces.length ? faces.map((f) => f.mana_cost).filter(Boolean).join(' // ') : undefined),
    cmc: c.cmc ?? 0,
    type_line: c.type_line ?? faces.map((f) => f.type_line).filter(Boolean).join(' // '),
    oracle_text: c.oracle_text ?? (faces.length ? faces.map((f) => f.oracle_text ?? '').join('\n//\n') : undefined),
    image_uris: pickImages(c.image_uris ?? faces[0]?.image_uris),
    card_faces: faces.length
      ? faces.map((f) => ({ name: f.name, mana_cost: f.mana_cost, type_line: f.type_line, oracle_text: f.oracle_text, image_uris: pickImages(f.image_uris) }))
      : undefined,
    prices: {
      usd: c.prices?.usd ?? null,
      usd_foil: c.prices?.usd_foil ?? null,
      usd_etched: c.prices?.usd_etched ?? null,
      eur: c.prices?.eur ?? null,
      eur_foil: c.prices?.eur_foil ?? null,
    },
    legalities: c.legalities,
    layout: c.layout,
    lang: c.lang,
    frame: c.frame,
    border_color: c.border_color,
    frame_effects: c.frame_effects?.length ? c.frame_effects : undefined,
    full_art: c.full_art || undefined,
    promo: c.promo ?? false,
    promo_types: c.promo_types?.length ? c.promo_types : undefined,
    reprint: c.reprint ?? false,
    textless: c.textless || undefined,
    finishes: c.finishes,
    released_at: c.released_at,
    fetchedAt: now,
  };
}

function pickImages(i: ScryfallCard['image_uris']) {
  if (!i) return undefined;
  return { small: i.small, normal: i.normal, large: i.large, art_crop: i.art_crop };
}

const ORDER = ['W', 'U', 'B', 'R', 'G'];
function sortColors(c: string[]): string[] {
  return [...c].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
}

export async function cacheScryfallCards(cards: ScryfallCard[]): Promise<CachedCard[]> {
  const now = Date.now();
  const fresh = cards.map((c) => toCachedCard(c, now));
  if (!fresh.length) return fresh;
  const existing = await db.cardCache.bulkGet(fresh.map((c) => c.id));
  const cached = fresh.map((c, i) => mergePriceHistory(existing[i], c));
  await db.cardCache.bulkPut(cached);
  return cached;
}

/**
 * Makes sure every id is in the cache, fetching missing cards from Scryfall in batches of 75. Each
 * batch is saved as soon as it arrives (so names and pictures fill in as it goes, and an interruption
 * keeps what was fetched). A batch that fails doesn't stop the others; the call then throws at the
 * end so the caller can try the rest again later.
 */
export async function ensureCards(ids: string[], client: ScryfallClient = scryfall, onProgress?: (done: number, total: number) => void): Promise<number> {
  // Only real Scryfall ids: one malformed id makes Scryfall reject its whole batch.
  const unique = [...new Set(ids)].filter((id) => SCRYFALL_ID.test(id));
  const existing = await db.cardCache.bulkGet(unique);
  const missing = unique.filter((_, i) => !existing[i]);
  if (!missing.length) return 0;
  let fetched = 0;
  let done = 0;
  let failure: unknown = null;
  // A batch Scryfall refuses (a 4xx other than "slow down") is split in half until the card it
  // objects to is found and skipped, so one bad card never blocks the other 74.
  const fetchBatch = async (batch: string[]): Promise<void> => {
    try {
      const res = await client.collection(batch.map((id) => ({ id })));
      await cacheScryfallCards(res.data);
      fetched += res.data.length;
    } catch (err) {
      const status = err instanceof ScryfallError ? err.status : 0;
      if (status >= 400 && status < 500 && status !== 429 && batch.length > 1) {
        const half = Math.ceil(batch.length / 2);
        await fetchBatch(batch.slice(0, half));
        await fetchBatch(batch.slice(half));
      } else if (!(status >= 400 && status < 500 && status !== 429)) {
        failure ??= err; // network trouble or Scryfall busy: try again later
      }
    }
  };
  for (const batch of chunk(missing, COLLECTION_BATCH)) {
    await fetchBatch(batch);
    done += batch.length;
    onProgress?.(done, missing.length);
  }
  if (failure) throw failure;
  return fetched;
}

/** Scryfall card ids are UUIDs. */
const SCRYFALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Re-fetches cached cards older than maxAge (default 7 days) to refresh prices. */
export async function refreshStalePrices(
  onProgress: (done: number, total: number) => void,
  client: ScryfallClient = scryfall,
  maxAgeMs = PRICE_MAX_AGE_MS,
): Promise<number> {
  const cutoff = Date.now() - maxAgeMs;
  const stale = await db.cardCache.where('fetchedAt').below(cutoff).primaryKeys();
  if (!stale.length) {
    onProgress(0, 0);
    return 0;
  }
  let refreshed = 0;
  for (const batch of chunk(stale, 75)) {
    const res = await client.collection(batch.map((id) => ({ id })));
    await cacheScryfallCards(res.data);
    refreshed += batch.length;
    onProgress(refreshed, stale.length);
  }
  return stale.length;
}

/** Re-fetches the given cards when their prices are older than maxAge (default: the daily update). */
export async function updatePrices(
  ids: string[],
  onProgress?: (done: number, total: number) => void,
  client: ScryfallClient = scryfall,
  maxAgeMs = DAILY_PRICE_AGE_MS,
): Promise<number> {
  const unique = [...new Set(ids)];
  const cutoff = Date.now() - maxAgeMs;
  const cards = await db.cardCache.bulkGet(unique);
  // Cards cached before promo / reprint were kept are fetched again too.
  const stale = unique.filter((_, i) => cards[i] && (cards[i]!.fetchedAt < cutoff || cards[i]!.promo === undefined));
  onProgress?.(0, stale.length);
  let done = 0;
  for (const batch of chunk(stale, 75)) {
    const res = await client.collection(batch.map((id) => ({ id })));
    await cacheScryfallCards(res.data);
    done += batch.length;
    onProgress?.(done, stale.length);
  }
  return stale.length;
}

// ---- sets (for set-name → code lookups and set icons) ----

let setsMemo: ScryfallSet[] | null = null;
// v2: with card counts (for set completion).
const SETS_KEY = 'scryfallSets2';

export async function getSets(client: ScryfallClient = scryfall): Promise<ScryfallSet[]> {
  if (setsMemo) return setsMemo;
  const stored = await getMeta<{ at: number; sets: ScryfallSet[] } | null>(SETS_KEY, null);
  if (stored && Date.now() - stored.at < PRICE_MAX_AGE_MS) {
    setsMemo = stored.sets;
    return setsMemo;
  }
  try {
    const sets = (await client.sets()).map((s) => ({ code: s.code, name: s.name, icon_svg_uri: s.icon_svg_uri, released_at: s.released_at, set_type: s.set_type, card_count: s.card_count, digital: s.digital, parent_set_code: s.parent_set_code }));
    setsMemo = sets;
    await setMeta(SETS_KEY, { at: Date.now(), sets });
    return sets;
  } catch (err) {
    if (stored) return stored.sets;
    throw err;
  }
}

export function setCodeForName(sets: ScryfallSet[], name: string): string | undefined {
  const n = normalizeName(name);
  return sets.find((s) => normalizeName(s.name) === n)?.code;
}

export function setIcon(sets: ScryfallSet[] | null, code: string): string | undefined {
  return sets?.find((s) => s.code === code)?.icon_svg_uri;
}

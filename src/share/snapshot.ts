// Read-only copies of a binder or the collection for share links. Only what a viewer needs is kept:
// card ids (for pictures), names, printings, quantities, finishes, prices, and for a binder its pockets.
// Nothing about bags, boxes, notes or your account goes in.
import type { BinderDef, CachedCard } from '../db/types';
import { usdPrice } from '../lib/format';
import type { SearchItem } from '../search/matcher';
import { sectionOf } from '../storage/binderPages';
import { pocketsFor } from '../storage/binderSlots';

export interface ShareCard {
  /** Scryfall id (pictures and links). */
  id: string;
  n: string;
  s: string;
  c: string;
  q: number;
  f?: 'foil' | 'etched';
  /** Language when not English. */
  l?: string;
  /** USD price for one copy. */
  p?: number;
  t?: string;
  /** Colors, e.g. "WU". */
  k?: string;
  r?: string;
  /** Binder shares: pockets (0-based) and section. */
  slots?: number[];
  sec?: string;
}

export interface ShareData {
  v: 1;
  kind: 'binder' | 'collection';
  title: string;
  note?: string;
  binder?: { cols: number; rows: number; sheets: number; type?: 'ring' | 'fixed'; stack: boolean };
  cards: ShareCard[];
  /** Owner side only: what the share was made from, so it can be updated. */
  source?: string;
  opts?: { prices: boolean; includeDecks?: boolean };
}

function baseCard(card: CachedCard | undefined, item: SearchItem, quantity: number): ShareCard {
  const c: ShareCard = { id: item.entry.scryfallId, n: card?.name ?? item.name, s: card?.set ?? '', c: card?.collector_number ?? '', q: quantity };
  if (item.entry.finish !== 'nonfoil') c.f = item.entry.finish;
  if (item.entry.language && item.entry.language !== 'en') c.l = item.entry.language;
  const p = usdPrice(card, item.entry.finish);
  if (p != null) c.p = Math.round(p * 100) / 100;
  if (card?.type_line) c.t = card.type_line;
  if (card?.colors?.length) c.k = card.colors.join('');
  if (card?.rarity) c.r = card.rarity;
  return c;
}

export function binderSnapshot(binder: BinderDef, items: SearchItem[], opts: { title: string; note?: string; prices: boolean }): ShareData {
  const cards = items.map((i) => {
    const c = baseCard(i.card, i, i.entry.quantity);
    c.slots = (i.entry.binderSlots ?? []).slice(0, pocketsFor(i, binder));
    c.sec = sectionOf(i, binder.sort).label || undefined;
    if (!opts.prices) delete c.p;
    return c;
  });
  return {
    v: 1,
    kind: 'binder',
    title: opts.title,
    note: opts.note || undefined,
    binder: { cols: binder.cols, rows: binder.rows, sheets: binder.sheets, type: binder.type, stack: binder.stackCopies },
    cards,
    source: binder.id,
    opts: { prices: opts.prices },
  };
}

/** Every card you own, one line per printing + finish + language. Cards in decks are optional. */
export function collectionSnapshot(items: SearchItem[], opts: { title: string; note?: string; prices: boolean; includeDecks: boolean }): ShareData {
  const merged = new Map<string, ShareCard>();
  for (const i of items) {
    if (i.entry.locationType === 'out' && !opts.includeDecks) continue;
    if (!i.card) continue;
    const key = `${i.entry.scryfallId}|${i.entry.finish}|${i.entry.language}`;
    const have = merged.get(key);
    if (have) have.q += i.entry.quantity;
    else {
      const c = baseCard(i.card, i, i.entry.quantity);
      if (!opts.prices) delete c.p;
      merged.set(key, c);
    }
  }
  const cards = [...merged.values()].sort((a, b) => a.n.localeCompare(b.n) || a.s.localeCompare(b.s));
  return { v: 1, kind: 'collection', title: opts.title, note: opts.note || undefined, cards, source: 'collection', opts: { prices: opts.prices, includeDecks: opts.includeDecks } };
}

/** Scryfall picture for a card id (the URL pattern Scryfall documents for its image CDN). */
export function scryfallImage(id: string, size: 'small' | 'normal' = 'normal'): string {
  return `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`;
}

/** A long random token for the link (not guessable, not derived from anything about you). */
export function newShareToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

export function shareUrl(token: string): string {
  return `${window.location.origin}${window.location.pathname}#/s/${token}`;
}

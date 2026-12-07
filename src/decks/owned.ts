// How much of a decklist the collection already covers. Any printing counts; cards that are out
// (pulled for another deck) don't.
import type { CachedCard, Entry } from '../db/types';
import { nameKey } from '../lib/text';
import { isBasicLand } from '../pull/match';
import type { PopularDeck } from './popular';

export interface OwnedPlace {
  label: string;
  /** Route to the bag / binder / inbox. */
  to: string;
  quantity: number;
  sort: number;
}

export interface OwnedCard {
  quantity: number;
  /** A printing you own, for linking to its card page. */
  scryfallId: string;
  places: OwnedPlace[];
}

export type Board = 'commander' | 'main' | 'side';

export interface DeckLine {
  board: Board;
  name: string;
  quantity: number;
  /** Copies of this line the collection covers (shared copies go to the commander, then main, then sideboard). */
  owned: number;
  basic: boolean;
  /** False for basic lands and (unless asked) sideboard cards: shown but not part of the totals. */
  counted: boolean;
}

export interface DeckScore {
  /** Cards of the deck you have (basics left out unless counted). */
  have: number;
  total: number;
  missing: number;
  /** 0..1 */
  pct: number;
  lines: DeckLine[];
}

export interface ScoreOptions {
  /** Count sideboard cards in the totals (they are always listed). */
  sideboard: boolean;
  basics: boolean;
}

export interface PlaceInfo {
  label: string;
  to: string;
  sort: number;
}

/** Copies per card name (front face, normalized), with where they are. */
export function ownedByName(entries: Entry[], cards: Map<string, CachedCard>, placeOf: (e: Entry) => PlaceInfo | null): Map<string, OwnedCard> {
  const out = new Map<string, OwnedCard>();
  for (const e of entries) {
    if (e.locationType === 'out' || e.quantity <= 0) continue;
    const card = cards.get(e.scryfallId);
    if (!card) continue;
    const place = placeOf(e);
    if (!place) continue;
    const key = nameKey(card.name);
    const o = out.get(key) ?? { quantity: 0, scryfallId: e.scryfallId, places: [] };
    o.quantity += e.quantity;
    const same = o.places.find((p) => p.to === place.to);
    if (same) same.quantity += e.quantity;
    else o.places.push({ ...place, quantity: e.quantity });
    out.set(key, o);
  }
  for (const o of out.values()) o.places.sort((a, b) => a.sort - b.sort);
  return out;
}

export function scoreDeck(deck: Pick<PopularDeck, 'commander' | 'main' | 'side'>, owned: Map<string, OwnedCard>, opts: ScoreOptions): DeckScore {
  const used = new Map<string, number>();
  const lines: DeckLine[] = [];
  const add = (board: Board, quantity: number, name: string) => {
    const key = nameKey(name);
    const left = (owned.get(key)?.quantity ?? 0) - (used.get(key) ?? 0);
    const take = Math.max(0, Math.min(left, quantity));
    used.set(key, (used.get(key) ?? 0) + take);
    const basic = isBasicLand(name);
    lines.push({ board, name, quantity, owned: take, basic, counted: !(basic && !opts.basics) && !(board === 'side' && !opts.sideboard) });
  };
  for (const name of deck.commander ?? []) add('commander', 1, name);
  for (const [q, n] of deck.main) add('main', q, n);
  for (const [q, n] of deck.side) add('side', q, n);
  let have = 0;
  let total = 0;
  for (const l of lines) {
    if (!l.counted) continue;
    have += l.owned;
    total += l.quantity;
  }
  return { have, total, missing: total - have, pct: total ? have / total : 0, lines };
}

export interface FinishCost {
  /** USD for the missing copies, at each card's cheapest printing. */
  cost: number;
  /** Missing copies with no known price (not in the cost). */
  unpriced: number;
}

/** What buying the cards you're missing would cost (counted lines only, so no basics and, unless asked, no sideboard). */
export function costToFinish(score: Pick<DeckScore, 'lines'>, prices: Record<string, number> | undefined): FinishCost {
  let cost = 0;
  let unpriced = 0;
  for (const l of score.lines) {
    const need = l.quantity - l.owned;
    if (!l.counted || need <= 0) continue;
    const p = prices?.[l.name];
    if (p === undefined) unpriced += need;
    else cost += need * p;
  }
  return { cost, unpriced };
}

/** Deck names that use a card, with how many copies. */
export function decksWithCard(name: string, decks: { format: string; formatName: string; deck: PopularDeck }[]): { format: string; formatName: string; deck: PopularDeck; quantity: number }[] {
  const key = nameKey(name);
  const out: { format: string; formatName: string; deck: PopularDeck; quantity: number }[] = [];
  for (const d of decks) {
    let q = 0;
    for (const n of d.deck.commander ?? []) if (nameKey(n) === key) q += 1;
    for (const [qty, n] of [...d.deck.main, ...d.deck.side]) if (nameKey(n) === key) q += qty;
    if (q) out.push({ ...d, quantity: q });
  }
  return out;
}

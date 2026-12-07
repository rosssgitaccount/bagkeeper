// Decks you're building: their planned cards are wishes (locationType 'wish', locationId = the deck).
// Each planned card is covered by spare copies you own (in bags, binders or the Inbox, not in a deck)
// or still to get; only what's still to get goes on the wishlist.
import type { CachedCard, Entry, PullList } from '../db/types';
import { nameKey } from '../lib/text';

export interface PlanCoverage {
  /** Copies of the planned card you own outside decks, set aside for it (shared fairly between decks). */
  covered: number;
  /** Copies still to get (wishlist). */
  short: number;
  /** Your spare copies (stacks) of the card, best first: the exact printing, then any printing. */
  spares: Entry[];
}

/** Card identity for matching any printing: oracle id, else the front-face name. */
export function cardKey(card: CachedCard | undefined, fallback = ''): string {
  if (card?.oracle_id) return `o:${card.oracle_id}`;
  return `n:${nameKey(card?.name ?? fallback)}`;
}

/**
 * How each planned deck card is covered. Spare copies go to planned cards in deck order (oldest deck
 * first), so two decks wanting the same card don't both count the one copy you have.
 */
export function planCoverage(wishes: Entry[], owned: Entry[], cards: Map<string, CachedCard>, pullLists: PullList[]): Map<string, PlanCoverage> {
  const decks = pullLists.filter((p) => p.kind === 'deck');
  const deckOrder = new Map(decks.map((d) => [d.id, d.createdAt]));
  const planned = wishes.filter((w) => deckOrder.has(w.locationId)).sort((a, b) => (deckOrder.get(a.locationId)! - deckOrder.get(b.locationId)!) || a.addedAt - b.addedAt);
  const spareByKey = new Map<string, Entry[]>();
  for (const e of owned) {
    if (e.locationType !== 'bag' && e.locationType !== 'inbox' && e.locationType !== 'binder') continue;
    const k = cardKey(cards.get(e.scryfallId));
    spareByKey.set(k, [...(spareByKey.get(k) ?? []), e]);
  }
  const left = new Map([...spareByKey].map(([k, list]) => [k, list.reduce((s, e) => s + e.quantity, 0)]));
  const out = new Map<string, PlanCoverage>();
  for (const w of planned) {
    const k = cardKey(cards.get(w.scryfallId));
    const free = left.get(k) ?? 0;
    const covered = Math.min(free, w.quantity);
    left.set(k, free - covered);
    const spares = [...(spareByKey.get(k) ?? [])].sort((a, b) => Number(b.scryfallId === w.scryfallId) - Number(a.scryfallId === w.scryfallId) || Number(!!a.pendingMove) - Number(!!b.pendingMove));
    out.set(w.id, { covered, short: w.quantity - covered, spares });
  }
  return out;
}

/** Copies on the wishlist: plain wishes and binder plans in full, deck plans only what you still need to get. */
export function wantedCount(wishes: Entry[], coverage: Map<string, PlanCoverage>): number {
  return wishes.reduce((s, w) => s + (coverage.get(w.id)?.short ?? w.quantity), 0);
}

/** Deck sections, in the order a decklist shows them. */
export const TYPE_ORDER = ['Commander', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land', 'Other'];

/** A card's deck section by its (front face's) type line: Creature, Instant, Land, … */
export function cardType(card: CachedCard | undefined): string {
  const t = card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '';
  for (const k of TYPE_ORDER.slice(1, -1)) if (t.includes(k)) return k;
  return 'Other';
}

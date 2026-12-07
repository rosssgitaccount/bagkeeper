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
  /**
   * Why copies you own don't count for this plan, when some are still to get: copies set aside for
   * other decks' plans (older decks come first), and copies already in decks or cubes.
   */
  elsewhere: { deckId: string; quantity: number; kind: 'planned' | 'in' }[];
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
  // Copies in decks and cubes, per card.
  const inDecks = new Map<string, Map<string, number>>();
  for (const e of owned) {
    if (e.locationType !== 'out' || !deckOrder.has(e.locationId) || e.quantity <= 0) continue;
    const k = cardKey(cards.get(e.scryfallId));
    const m = inDecks.get(k) ?? new Map<string, number>();
    m.set(e.locationId, (m.get(e.locationId) ?? 0) + e.quantity);
    inDecks.set(k, m);
  }
  // Spare copies set aside so far, per card and deck.
  const claimed = new Map<string, Map<string, number>>();
  const out = new Map<string, PlanCoverage>();
  for (const w of planned) {
    const k = cardKey(cards.get(w.scryfallId));
    const free = left.get(k) ?? 0;
    const covered = Math.min(free, w.quantity);
    left.set(k, free - covered);
    const spares = [...(spareByKey.get(k) ?? [])].sort((a, b) => Number(b.scryfallId === w.scryfallId) - Number(a.scryfallId === w.scryfallId) || Number(!!a.pendingMove) - Number(!!b.pendingMove));
    const elsewhere: PlanCoverage['elsewhere'] = [];
    if (covered < w.quantity) {
      for (const [deckId, quantity] of claimed.get(k) ?? []) elsewhere.push({ deckId, quantity, kind: 'planned' });
      for (const [deckId, quantity] of inDecks.get(k) ?? []) elsewhere.push({ deckId, quantity, kind: 'in' });
    }
    if (covered) {
      const m = claimed.get(k) ?? new Map<string, number>();
      m.set(w.locationId, (m.get(w.locationId) ?? 0) + covered);
      claimed.set(k, m);
    }
    out.set(w.id, { covered, short: w.quantity - covered, spares, elsewhere });
  }
  return out;
}

/** Where the copies you own are, for a planned card that's still to get: "planned for Izzet", "in Grixis", "already in this deck". */
export function elsewhereText(cov: PlanCoverage | undefined, deckId: string, nameOf: (deckId: string) => string): string {
  return (cov?.elsewhere ?? [])
    .map((x) => {
      const n = x.quantity > 1 ? `${x.quantity} ` : '';
      if (x.deckId === deckId) return x.kind === 'in' ? `${n}already in this deck` : `${n}planned on another line here`;
      return `${n}${x.kind === 'in' ? 'in' : 'planned for'} ${nameOf(x.deckId)}`;
    })
    .join('; ');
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

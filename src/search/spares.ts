// Spares: copies of a card beyond the ones you want to keep. Copies in decks and cubes are in use, and
// copies set aside for decks you're building are spoken for; of the rest you keep the best ones (the
// most valuable) and the others are spare, to trade or sell.
import type { CachedCard, Entry } from '../db/types';
import { cardKey, type PlanCoverage } from '../decks/building';
import type { SearchItem } from './matcher';

export interface SpareCopy {
  item: SearchItem;
  /** Spare copies from this stack. */
  quantity: number;
  price: number;
}

export interface SpareRow {
  key: string;
  name: string;
  card?: CachedCard;
  /** Every copy you own (decks included). */
  owned: number;
  /** In decks and cubes. */
  inDecks: number;
  /** Set aside for decks you're building. */
  planned: number;
  /** Copies you keep (the most valuable free ones). */
  kept: number;
  spare: number;
  /** What the spare copies are worth. */
  value: number;
  /** The spare copies, in walking order. */
  copies: SpareCopy[];
}

/**
 * @param keep copies of each card to keep outside decks (on top of the ones planned for decks).
 * @param priceOf price of one copy of a stack.
 */
export function findSpares(items: SearchItem[], wishes: Entry[], coverage: Map<string, PlanCoverage>, cards: Map<string, CachedCard>, keep: number, priceOf: (i: SearchItem) => number): SpareRow[] {
  const planned = new Map<string, number>();
  for (const w of wishes) {
    const c = coverage.get(w.id)?.covered ?? 0;
    if (!c) continue;
    const k = cardKey(cards.get(w.scryfallId));
    planned.set(k, (planned.get(k) ?? 0) + c);
  }
  const groups = new Map<string, SearchItem[]>();
  for (const i of items) {
    if (i.entry.locationType === 'wish') continue;
    const k = cardKey(i.card, i.name);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const out: SpareRow[] = [];
  for (const [key, list] of groups) {
    const free = list.filter((i) => i.entry.locationType !== 'out' && !i.entry.pendingMove);
    const freeCount = free.reduce((t, i) => t + i.entry.quantity, 0);
    const reserved = planned.get(key) ?? 0;
    const spare = Math.max(0, freeCount - reserved - keep);
    if (!spare) continue;
    // Keep the most valuable copies; the cheapest are spare.
    const units = free.flatMap((i) => Array.from({ length: i.entry.quantity }, () => i)).sort((a, b) => priceOf(a) - priceOf(b));
    const spareUnits = units.slice(0, spare);
    const by = new Map<string, SpareCopy>();
    for (const u of spareUnits) {
      const c = by.get(u.entry.id) ?? { item: u, quantity: 0, price: priceOf(u) };
      c.quantity++;
      by.set(u.entry.id, c);
    }
    const copies = [...by.values()].sort((a, b) => a.item.locSort - b.item.locSort);
    out.push({
      key,
      name: list[0].name,
      card: list.find((i) => i.card)?.card,
      owned: list.reduce((t, i) => t + i.entry.quantity, 0),
      inDecks: list.filter((i) => i.entry.locationType === 'out').reduce((t, i) => t + i.entry.quantity, 0),
      planned: Math.min(reserved, freeCount),
      kept: Math.min(keep, Math.max(0, freeCount - reserved)),
      spare,
      value: copies.reduce((t, c) => t + c.price * c.quantity, 0),
      copies,
    });
  }
  return out.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

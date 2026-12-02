// Keeping cards with the same name together in a bag (any printing): finding a same-name card that
// isn't next to this one, so the card checker can say where to move it.
import type { SearchItem } from '../search/matcher';
import { nameKey } from '../lib/text';

/** Same card, any printing: oracle id when known, else the normalized name. */
export function sameCardKey(item: Pick<SearchItem, 'card' | 'name'>): string {
  return item.card?.oracle_id ?? nameKey(item.card?.name ?? item.name);
}

export interface Twin {
  /** The same-name stack this one should go next to. */
  twin: SearchItem;
  /** Where it is compared with this card: already passed (earlier) or still to come (later). */
  direction: 'earlier' | 'later';
}

/**
 * For a stack in a bag (stacks in bag order, front first): the nearest other stack of the same card
 * that isn't already next to it (stacks of the same card in a row count as together). Null when all
 * copies of the card are together.
 */
export function findTwin(ordered: SearchItem[], entryId: string): Twin | null {
  const i = ordered.findIndex((s) => s.entry.id === entryId);
  if (i < 0) return null;
  const key = sameCardKey(ordered[i]);
  // The run of same-card stacks this one belongs to.
  let from = i;
  while (from > 0 && sameCardKey(ordered[from - 1]) === key) from--;
  let to = i;
  while (to < ordered.length - 1 && sameCardKey(ordered[to + 1]) === key) to++;
  let best: { k: number; d: number } | null = null;
  ordered.forEach((s, k) => {
    if (k >= from && k <= to) return;
    if (sameCardKey(s) !== key) return;
    const d = Math.abs(k - i);
    if (!best || d < best.d) best = { k, d };
  });
  if (!best) return null;
  const { k } = best as { k: number; d: number };
  return { twin: ordered[k], direction: k < i ? 'earlier' : 'later' };
}

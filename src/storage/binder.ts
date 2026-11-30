// Binder flagging: cards worth more than a threshold (USD, TCGplayer market price via Scryfall)
// come out of the chaos-sorted bags and live in a binder instead.
import type { CachedCard, Finish } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { usdPrice } from '../lib/format';

/** True when one copy is worth more than the threshold. Unknown prices and a 0 threshold never flag. */
export function isBinderWorthy(card: CachedCard | undefined, finish: Finish, threshold: number): boolean {
  if (!(threshold > 0)) return false;
  const p = usdPrice(card, finish);
  return p != null && p > threshold;
}

/** Cards that should move to the binder: over the threshold and still in a bag or the Inbox, in walking order. */
export function binderCandidates(items: SearchItem[], threshold: number): SearchItem[] {
  return items
    .filter((i) => (i.entry.locationType === 'bag' || i.entry.locationType === 'inbox') && isBinderWorthy(i.card, i.entry.finish, threshold))
    .sort((a, b) => a.locSort - b.locSort || a.name.localeCompare(b.name));
}

/** Binder cards whose price has dropped to the threshold or below (so they could go back to the bags). */
export function binderBelowThreshold(items: SearchItem[], threshold: number): SearchItem[] {
  if (!(threshold > 0)) return [];
  return items
    .filter((i) => {
      if (i.entry.locationType !== 'binder') return false;
      const p = usdPrice(i.card, i.entry.finish);
      return p != null && p <= threshold;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface StackRow {
  quantity: number;
  card: CachedCard | undefined;
  finish: Finish;
}

export interface BinderPick {
  rowIndex: number;
  name: string;
  quantity: number;
  /** 1-based positions in the scanned stack (first and last copy of this row). */
  from: number;
  to: number;
  price: number;
}

/**
 * Splits an import (rows in stack order) into rows that go to bags and rows that go to the binder,
 * and records where each binder card sits in the physical stack so it can be pulled out first.
 */
export function splitForBinder(rows: StackRow[], threshold: number): { bagRows: number[]; picks: BinderPick[] } {
  const bagRows: number[] = [];
  const picks: BinderPick[] = [];
  let pos = 0;
  rows.forEach((r, rowIndex) => {
    const from = pos + 1;
    pos += r.quantity;
    if (isBinderWorthy(r.card, r.finish, threshold)) {
      picks.push({ rowIndex, name: r.card?.name ?? '?', quantity: r.quantity, from, to: pos, price: usdPrice(r.card, r.finish) ?? 0 });
    } else {
      bagRows.push(rowIndex);
    }
  });
  return { bagRows, picks };
}

function money(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** "Pull 3 cards over $5.00 out of the stack for the binder first: #4 Ragavan ($45.10), #12–13 Sol Ring ×2 ($6.20 each)" */
export function describeBinderPull(picks: BinderPick[], threshold: number): string {
  const total = picks.reduce((s, p) => s + p.quantity, 0);
  const list = picks
    .map((p) => {
      const at = p.from === p.to ? `#${p.from}` : `#${p.from}–${p.to}`;
      return `${at} ${p.name}${p.quantity > 1 ? ` ×${p.quantity}` : ''} (${money(p.price)}${p.quantity > 1 ? ' each' : ''})`;
    })
    .join(', ');
  return `Pull ${total} card${total === 1 ? '' : 's'} over ${money(threshold)} out of the stack for the binder first: ${list}`;
}

/** "binder" when over the binder amount, "sleeve" when at least the sleeve amount, otherwise none. */
export function valueFlag(card: CachedCard | undefined, finish: Finish, settings: { binderThreshold: number; sleeveThreshold: number }): { kind: 'binder' | 'sleeve'; price: number } | null {
  const price = usdPrice(card, finish);
  if (price == null) return null;
  if (settings.binderThreshold > 0 && price > settings.binderThreshold) return { kind: 'binder', price };
  if (settings.sleeveThreshold > 0 && price >= settings.sleeveThreshold) return { kind: 'sleeve', price };
  return null;
}

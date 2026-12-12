// Sales: one card or a deal of several for one price. A deal's price is shared out over its cards by
// their market value (evenly when none has a price), in cents, so the shares always add up to the price.
import type { Entry } from '../db/types';

/** Splits a total over parts weighted by value; the result is in cents and adds up to the total exactly. */
export function splitPrice(total: number, values: number[]): number[] {
  const cents = Math.round(total * 100);
  if (!values.length) return [];
  const weights = values.some((v) => v > 0) ? values.map((v) => Math.max(0, v)) : values.map(() => 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (cents * w) / sum);
  const out = raw.map(Math.floor);
  let left = cents - out.reduce((a, b) => a + b, 0);
  // The leftover cents go to the parts that lost the most to rounding.
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k][1]]++;
  return out.map((c) => c / 100);
}

export interface Deal {
  id: string;
  at: number;
  total: number;
  cards: number;
  note?: string;
  currency: string;
  stacks: Entry[];
  /** Market value of the cards when sold (where known). */
  market: number;
  /** What you paid for them, when every card has a purchase price. */
  paid?: number;
}

/** Sold cards grouped into their deals, newest first. */
export function groupDeals(sold: Entry[]): Deal[] {
  const by = new Map<string, Entry[]>();
  for (const e of sold) {
    if (e.locationType !== 'sold' || !e.sale) continue;
    by.set(e.locationId, [...(by.get(e.locationId) ?? []), e]);
  }
  return [...by.entries()]
    .map(([id, stacks]) => {
      const s = stacks[0].sale!;
      const paidAll = stacks.every((x) => x.purchasePrice != null);
      return {
        id,
        at: s.at,
        total: s.dealTotal,
        cards: stacks.reduce((a, x) => a + x.quantity, 0),
        note: s.note,
        currency: s.currency,
        stacks: stacks.sort((a, b) => (b.sale?.price ?? 0) - (a.sale?.price ?? 0)),
        market: stacks.reduce((a, x) => a + (x.sale?.market ?? 0), 0),
        paid: paidAll ? stacks.reduce((a, x) => a + (x.purchasePrice ?? 0) * x.quantity, 0) : undefined,
      };
    })
    .sort((a, b) => b.at - a.at);
}

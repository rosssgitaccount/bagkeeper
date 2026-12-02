// "Twins": when a card in a new stack has an identical copy (same printing, finish and language) in a
// bag that still has room, it's pulled out of the stack and goes into that bag next to its twin,
// instead of wherever the stack happens to be bagged.
import type { CachedCard, Finish } from '../db/types';

export function twinKey(scryfallId: string, finish: Finish, language: string): string {
  return `${scryfallId}|${finish}|${language || 'en'}`;
}

/** A bag that already holds a card, with the room it has left. */
export interface TwinHome {
  bagId: string;
  label: string;
  free: number;
}

export interface TwinRow {
  quantity: number;
  card: CachedCard | undefined;
  finish: Finish;
  language: string;
}

export interface TwinPick {
  rowIndex: number;
  name: string;
  quantity: number;
  /** 1-based positions in the stack (first and last copy pulled). */
  from: number;
  to: number;
  bagId: string;
  label: string;
}

/**
 * Splits a stack (rows in stack order) into cards that join their twins and the rest. `homes` lists,
 * per twinKey, the open bags with room that hold that card (best first). Returns, per row, how many
 * copies stay in the stack, the picks (with stack positions, for the "pull these out" instruction) and
 * how much room the picks use in each bag.
 */
export function splitForTwins(rows: TwinRow[], homes: Map<string, TwinHome[]>): { rest: number[]; picks: TwinPick[]; used: Map<string, number> } {
  const free = new Map<string, number>();
  for (const list of homes.values()) for (const h of list) free.set(h.bagId, h.free);
  const used = new Map<string, number>();
  const picks: TwinPick[] = [];
  const rest: number[] = [];
  let pos = 0;
  rows.forEach((r, rowIndex) => {
    let taken = 0;
    const key = r.card ? twinKey(r.card.id, r.finish, r.language) : '';
    for (const h of homes.get(key) ?? []) {
      const room = free.get(h.bagId) ?? 0;
      if (taken >= r.quantity) break;
      if (room <= 0) continue;
      const n = Math.min(room, r.quantity - taken);
      picks.push({ rowIndex, name: r.card?.name ?? '?', quantity: n, from: pos + taken + 1, to: pos + taken + n, bagId: h.bagId, label: h.label });
      free.set(h.bagId, room - n);
      used.set(h.bagId, (used.get(h.bagId) ?? 0) + n);
      taken += n;
    }
    rest.push(r.quantity - taken);
    pos += r.quantity;
  });
  return { rest, picks, used };
}

/** "Pull 3 cards out of the stack to go next to the same card: #3 Sol Ring → B1-R1-02, #7–8 Opt ×2 → B1-R2-01" */
export function describeTwinPull(picks: TwinPick[]): string {
  const total = picks.reduce((s, p) => s + p.quantity, 0);
  const list = picks.map((p) => `${p.from === p.to ? `#${p.from}` : `#${p.from}–${p.to}`} ${p.name}${p.quantity > 1 ? ` ×${p.quantity}` : ''} → ${p.label}`).join(', ');
  return `Pull ${total} card${total === 1 ? '' : 's'} out of the stack to go next to the same card in a bag: ${list}`;
}

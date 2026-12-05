// "Pull a list in": a pasted list of cards goes into a deck, cube or binder, taking your copies from where
// they are now (bags, the Inbox, other binders). Copies already in the destination count first; the rest
// are picked like a pull list (matching finish first, bags before the Inbox, big stacks, walking order).
import type { PullPick } from '../db/types';
import type { TextLine } from '../import/text';
import { matchDecklist, type InventoryItem, type MatchOptions } from './match';

export interface PullIntoPlan {
  /** Copies the list asks for (after leaving out basics, when asked). */
  requested: number;
  /** Copies already in the destination, by card name. */
  already: { name: string; quantity: number }[];
  /** Copies to take from elsewhere. */
  picks: PullPick[];
  /** Copies you don't have anywhere it can take from. */
  missing: { quantity: number; name: string }[];
}

export function planPullInto(lines: TextLine[], atDestination: InventoryItem[], sources: InventoryItem[], opts: MatchOptions): PullIntoPlan {
  // matchDecklist never takes from decks ('out'); copies already in a destination deck still count here.
  const here = atDestination.map((i) => ({ ...i, locationType: 'binder' as const }));
  const first = matchDecklist(lines, here, opts);
  const already = new Map<string, number>();
  for (const p of first.picks) already.set(p.name, (already.get(p.name) ?? 0) + p.quantity);
  const rest: TextLine[] = first.lines
    .filter((l) => l.quantity > l.found)
    .map((l) => ({ quantity: l.quantity - l.found, name: l.name, setCode: l.setCode, collectorNumber: l.collectorNumber, finish: l.finish ?? 'nonfoil' }));
  const second = matchDecklist(rest, sources, opts);
  return {
    requested: first.lines.reduce((t, l) => t + l.quantity, 0),
    already: [...already].map(([name, quantity]) => ({ name, quantity })).sort((a, b) => a.name.localeCompare(b.name)),
    picks: second.picks,
    missing: second.missing,
  };
}

/** One move per source stack (a stack can be picked for more than one line in exact-printing mode). */
export function movesOf(picks: PullPick[]): { entryId: string; quantity: number }[] {
  const by = new Map<string, number>();
  for (const p of picks) by.set(p.sourceEntryId, (by.get(p.sourceEntryId) ?? 0) + p.quantity);
  return [...by].map(([entryId, quantity]) => ({ entryId, quantity }));
}

/** Missing copies minus the ones already on the destination's wishlist (so pulling twice doesn't double them). */
export function missingToWish(missing: { quantity: number; name: string }[], wanted: Map<string, number>, key: (name: string) => string): { quantity: number; name: string }[] {
  const left = new Map(wanted);
  const out: { quantity: number; name: string }[] = [];
  for (const m of missing) {
    const k = key(m.name);
    const have = left.get(k) ?? 0;
    const use = Math.min(have, m.quantity);
    left.set(k, have - use);
    if (m.quantity - use > 0) out.push({ quantity: m.quantity - use, name: m.name });
  }
  return out;
}

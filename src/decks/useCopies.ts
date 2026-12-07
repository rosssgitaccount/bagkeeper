// "Use my copies": for a deck or cube you're building, which of your own copies go into it. Each planned
// card gets as many copies as you have to spare (see planCoverage), taken from the places you choose,
// picking among several copies by price or by the printing on the list.
import type { CachedCard, Entry } from '../db/types';
import { usdPrice } from '../lib/format';
import type { PlanCoverage } from './building';

export type CopySource = 'bag' | 'inbox' | 'binder';
export type CopyPolicy = 'cheapest' | 'listed' | 'nicest';

export interface CopyChoice {
  wish: Entry;
  /** Copies to take for this planned card. */
  need: number;
  /** Your stacks that could go in, best first for the policy. */
  candidates: Entry[];
}

/** The copy is the printing planned (a card planned as "any printing" has none). */
const isListed = (e: Entry, wish: Entry) => !wish.anyPrinting && e.scryfallId === wish.scryfallId && e.finish === wish.finish;

export function copyChoices(planned: Entry[], coverage: Map<string, PlanCoverage>, cards: Map<string, CachedCard>, deckId: string, sources: CopySource[], policy: CopyPolicy): CopyChoice[] {
  const price = (e: Entry) => usdPrice(cards.get(e.scryfallId), e.finish) ?? 0;
  const out: CopyChoice[] = [];
  for (const wish of planned) {
    const cov = coverage.get(wish.id);
    if (!cov?.covered) continue;
    // Copies already waiting in Tasks to move into this deck count as taken.
    const tasked = cov.spares.filter((s) => s.pendingMove?.destType === 'out' && s.pendingMove.destId === deckId).reduce((t, s) => t + Math.min(s.pendingMove!.quantity, s.quantity), 0);
    const candidates = cov.spares
      .filter((s) => !s.pendingMove && sources.includes(s.locationType as CopySource))
      .sort((a, b) => {
        if (policy === 'listed' && isListed(a, wish) !== isListed(b, wish)) return isListed(a, wish) ? -1 : 1;
        const d = policy === 'nicest' ? price(b) - price(a) : price(a) - price(b);
        // Same price: the printing planned, then the planned language (English unless you said otherwise).
        return d || Number(isListed(b, wish)) - Number(isListed(a, wish)) || Number(b.language === wish.language) - Number(a.language === wish.language);
      });
    const have = candidates.reduce((t, s) => t + s.quantity, 0);
    const need = Math.min(cov.covered - tasked, have);
    if (need > 0) out.push({ wish, need, candidates });
  }
  return out;
}

/** The moves for the choices: your pick for a card first (`chosen`: wish id → entry id), then the policy's order. */
export function pickCopies(choices: CopyChoice[], chosen: Map<string, string> = new Map()): { entryId: string; quantity: number }[] {
  const used = new Map<string, number>();
  for (const c of choices) {
    const pick = chosen.get(c.wish.id);
    const order = pick ? [...c.candidates.filter((e) => e.id === pick), ...c.candidates.filter((e) => e.id !== pick)] : c.candidates;
    let need = c.need;
    for (const e of order) {
      if (need <= 0) break;
      const free = e.quantity - (used.get(e.id) ?? 0);
      if (free <= 0) continue;
      const n = Math.min(free, need);
      used.set(e.id, (used.get(e.id) ?? 0) + n);
      need -= n;
    }
  }
  return [...used].map(([entryId, quantity]) => ({ entryId, quantity }));
}

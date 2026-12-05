// "Pull a list in": a pasted list of cards goes into a deck, cube or binder, taking your copies from where
// they are now (bags, the Inbox, other binders). Copies already in the destination count first; the rest
// are picked like a pull list (matching finish first, bags before the Inbox, big stacks, walking order).
// When you own a card in more than one printing and the list doesn't say which, you're asked.
import type { Finish, PullPick } from '../db/types';
import type { TextLine } from '../import/text';
import { nameKey } from '../lib/text';
import { matchDecklist, type InventoryItem, type MatchOptions } from './match';

/** One printing you own: card + finish + language. */
export const printKey = (i: { scryfallId: string; finish: Finish; language: string }) => `${i.scryfallId}|${i.finish}|${i.language}`;

export interface PrintingOption {
  key: string;
  scryfallId: string;
  finish: Finish;
  language: string;
  /** Copies you can take of it. */
  quantity: number;
  /** Where they are, in walking order. */
  where: string[];
}

/** A card the list doesn't pin to a printing, that you own in more than one. */
export interface PrintingQuestion {
  /** nameKey of the card. */
  key: string;
  name: string;
  /** Copies still to pull. */
  need: number;
  options: PrintingOption[];
  /** The printing chosen (none until you choose). */
  chosen?: string;
}

export interface PullIntoPlan {
  /** Copies the list asks for (after leaving out basics, when asked). */
  requested: number;
  /** Copies already in the destination, by card name. */
  already: { name: string; quantity: number }[];
  /** Copies to take from elsewhere. */
  picks: PullPick[];
  /** Copies you don't have anywhere it can take from. */
  missing: { quantity: number; name: string }[];
  /** Cards to choose a printing for before pulling. */
  questions: PrintingQuestion[];
}

/**
 * @param choices card (nameKey) → chosen printing (printKey). Those copies go first; if there aren't enough,
 * the rest come from your other printings of it.
 */
export function planPullInto(lines: TextLine[], atDestination: InventoryItem[], sources: InventoryItem[], opts: MatchOptions, choices: Record<string, string> = {}): PullIntoPlan {
  // matchDecklist never takes from decks ('out'); copies already in a destination deck still count here.
  const here = atDestination.map((i) => ({ ...i, locationType: 'binder' as const }));
  const first = matchDecklist(lines, here, opts);
  const already = new Map<string, number>();
  for (const p of first.picks) already.set(p.name, (already.get(p.name) ?? 0) + p.quantity);
  const rest = first.lines
    .filter((l) => l.quantity > l.found)
    .map((l) => ({ quantity: l.quantity - l.found, name: l.name, setCode: l.setCode, collectorNumber: l.collectorNumber, finish: l.finish ?? ('nonfoil' as Finish) }));

  // Which printing for each card the list leaves open.
  const byName = new Map<string, InventoryItem[]>();
  for (const i of sources) if (i.quantity > 0) byName.set(nameKey(i.name), [...(byName.get(nameKey(i.name)) ?? []), i]);
  // The printing the list itself names, if any (merged lines lose it when exact printing is off).
  const named0 = new Map<string, TextLine>();
  for (const l of lines) if (l.setCode && !named0.has(nameKey(l.name))) named0.set(nameKey(l.name), l);
  const questions: PrintingQuestion[] = [];
  const chosen = new Map<string, string>();
  for (const r of rest) {
    const k = nameKey(r.name);
    if (opts.exactPrinting && r.setCode) continue; // pinned by the list
    const l = r.setCode ? r : { ...r, setCode: named0.get(k)?.setCode, collectorNumber: named0.get(k)?.collectorNumber, finish: named0.get(k)?.finish ?? r.finish };
    const items = byName.get(k) ?? [];
    const groups = new Map<string, PrintingOption>();
    for (const i of [...items].sort((a, b) => a.locSort - b.locSort)) {
      const pk = printKey(i);
      const g = groups.get(pk) ?? { key: pk, scryfallId: i.scryfallId, finish: i.finish, language: i.language, quantity: 0, where: [] };
      g.quantity += i.quantity;
      if (!g.where.includes(i.locationLabel)) g.where.push(i.locationLabel);
      groups.set(pk, g);
    }
    if (groups.size < 2) continue;
    // The list names a set (and number): that printing, when you have exactly one match for it.
    const named = l.setCode ? [...groups.values()].filter((g) => items.some((i) => printKey(i) === g.key && i.setCode === l.setCode && (!l.collectorNumber || (i.collectorNumber ?? '').toLowerCase() === l.collectorNumber.toLowerCase()) && (l.finish === 'nonfoil' || i.finish === l.finish))) : [];
    if (named.length === 1) {
      chosen.set(k, named[0].key);
      continue;
    }
    const pick = choices[k] && groups.has(choices[k]) ? choices[k] : undefined;
    if (pick) chosen.set(k, pick);
    questions.push({ key: k, name: l.name, need: l.quantity, options: [...groups.values()], chosen: pick });
  }

  // Chosen printings first; anything they can't cover comes from your other printings of the card.
  const preferred = sources.filter((i) => !chosen.has(nameKey(i.name)) || chosen.get(nameKey(i.name)) === printKey(i));
  const second = matchDecklist(rest, preferred, opts);
  let picks = second.picks;
  let missing = second.missing;
  const short = second.missing.filter((m) => chosen.has(nameKey(m.name)));
  if (short.length) {
    const used = new Map<string, number>();
    for (const p of picks) used.set(p.sourceEntryId, (used.get(p.sourceEntryId) ?? 0) + p.quantity);
    const others = sources.filter((i) => chosen.has(nameKey(i.name)) && chosen.get(nameKey(i.name)) !== printKey(i)).map((i) => ({ ...i, quantity: i.quantity - (used.get(i.entryId) ?? 0) }));
    const third = matchDecklist(short.map((m) => ({ quantity: m.quantity, name: m.name, finish: 'nonfoil' as Finish })), others, { ...opts, exactPrinting: false });
    picks = [...picks, ...third.picks];
    const shortKeys = new Set(short.map((m) => nameKey(m.name)));
    missing = [...missing.filter((m) => !shortKeys.has(nameKey(m.name))), ...third.missing];
  }
  return {
    requested: first.lines.reduce((t, l) => t + l.quantity, 0),
    already: [...already].map(([name, quantity]) => ({ name, quantity })).sort((a, b) => a.name.localeCompare(b.name)),
    picks,
    missing,
    questions,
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

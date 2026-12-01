// Set completion: how many of a set's printings you own (each collector number counts once).
import type { SearchItem } from '../search/matcher';
import type { ScryfallSet } from '../scryfall/types';

export interface SetProgress {
  code: string;
  name: string;
  type?: string;
  released?: string;
  icon?: string;
  /** Different printings (collector numbers) you own. */
  owned: number;
  /** Printings in the set (Scryfall's count). */
  total: number;
  pct: number;
  /** Copies you own from this set. */
  copies: number;
}

/** Set kinds that aren't collected as sets (left out unless asked). */
export const MINOR_SET_TYPES = new Set(['token', 'memorabilia', 'minigame', 'alchemy', 'treasure_chest', 'vanguard']);

/** Every set you own at least one card from, with how much of it you have. */
export function setProgress(items: SearchItem[], sets: ScryfallSet[]): SetProgress[] {
  const numbers = new Map<string, Set<string>>();
  const copies = new Map<string, number>();
  for (const i of items) {
    if (i.entry.locationType === 'out' || !i.card) continue;
    const code = i.card.set.toLowerCase();
    if (!numbers.has(code)) numbers.set(code, new Set());
    numbers.get(code)!.add(i.card.collector_number);
    copies.set(code, (copies.get(code) ?? 0) + i.entry.quantity);
  }
  const byCode = new Map(sets.map((s) => [s.code.toLowerCase(), s]));
  const out: SetProgress[] = [];
  for (const [code, nums] of numbers) {
    const s = byCode.get(code);
    const total = Math.max(s?.card_count ?? 0, nums.size);
    out.push({ code, name: s?.name ?? code.toUpperCase(), type: s?.set_type, released: s?.released_at, icon: s?.icon_svg_uri, owned: nums.size, total, pct: total ? nums.size / total : 0, copies: copies.get(code) ?? 0 });
  }
  return out;
}

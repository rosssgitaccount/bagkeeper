import type { Condition, Finish, LocationType, PullLineState, PullPick } from '../db/types';
import type { TextLine } from '../import/text';
import { nameKey } from '../lib/text';
import { uuid } from '../lib/ids';

/** A stack of copies the pull planner can take from (bag or inbox entries only). */
export interface InventoryItem {
  entryId: string;
  scryfallId: string;
  name: string;
  setCode?: string;
  collectorNumber?: string;
  finish: Finish;
  condition: Condition;
  language: string;
  quantity: number;
  locationType: LocationType;
  locationId: string;
  /** Walking-order key: box number, row, position (inbox sorts last). */
  locSort: number;
  locationLabel: string;
}

export interface MatchOptions {
  /** Only match the exact set + collector number when the decklist line names one. */
  exactPrinting: boolean;
  /** Skip basic lands (they usually live in a separate land box). */
  ignoreBasics: boolean;
}

export interface MatchResult {
  lines: PullLineState[];
  picks: PullPick[];
  missing: { quantity: number; name: string }[];
}

const BASICS = new Set(
  ['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes'].flatMap((b) => [b, `snow covered ${b}`]),
);

export function isBasicLand(name: string): boolean {
  return BASICS.has(nameKey(name));
}

interface LineGroup {
  quantity: number;
  name: string;
  setCode?: string;
  collectorNumber?: string;
  finish?: Finish;
}

/** Merge duplicate decklist lines (same card, or same printing in exact mode). */
function groupLines(lines: TextLine[], opts: MatchOptions): LineGroup[] {
  const groups = new Map<string, LineGroup>();
  for (const l of lines) {
    if (opts.ignoreBasics && isBasicLand(l.name)) continue;
    const exact = opts.exactPrinting && l.setCode;
    const key = exact ? `${nameKey(l.name)}|${l.setCode}|${l.collectorNumber ?? ''}|${l.finish}` : nameKey(l.name);
    const g = groups.get(key);
    if (g) g.quantity += l.quantity;
    else
      groups.set(key, {
        quantity: l.quantity,
        name: l.name,
        setCode: exact ? l.setCode : undefined,
        collectorNumber: exact ? l.collectorNumber : undefined,
        finish: exact || l.finish !== 'nonfoil' ? l.finish : undefined,
      });
  }
  return [...groups.values()];
}

/**
 * Matches a decklist against the collection. Any printing counts unless exactPrinting is set.
 * Copies come preferably from the finish asked for, then English ones (a list rarely means a foreign copy),
 * then bags before the Inbox, then the biggest stacks (fewer stops), then in walking order.
 */
export function matchDecklist(lines: TextLine[], inventory: InventoryItem[], opts: MatchOptions): MatchResult {
  const byName = new Map<string, InventoryItem[]>();
  for (const item of inventory) {
    if (item.locationType === 'out' || item.quantity <= 0) continue;
    const keys = new Set([nameKey(item.name)]);
    for (const k of keys) {
      const list = byName.get(k) ?? [];
      list.push(item);
      byName.set(k, list);
    }
  }
  const used = new Map<string, number>();
  const picks: PullPick[] = [];
  const missing: { quantity: number; name: string }[] = [];
  const states: PullLineState[] = [];

  groupLines(lines, opts).forEach((line, lineIndex) => {
    let candidates = (byName.get(nameKey(line.name)) ?? []).filter((i) => i.quantity - (used.get(i.entryId) ?? 0) > 0);
    if (line.setCode) {
      candidates = candidates.filter(
        (i) => i.setCode === line.setCode && (!line.collectorNumber || (i.collectorNumber ?? '').toLowerCase() === line.collectorNumber.toLowerCase()),
      );
      // A line that asks for a foil wants a foil; a plain line takes a foil of that printing when there's no plain one.
      if (line.finish && line.finish !== 'nonfoil') candidates = candidates.filter((i) => i.finish === line.finish);
    }
    candidates.sort((a, b) => {
      const fa = line.finish ? Number(a.finish === line.finish) : Number(a.finish === 'nonfoil');
      const fb = line.finish ? Number(b.finish === line.finish) : Number(b.finish === 'nonfoil');
      const avA = a.quantity - (used.get(a.entryId) ?? 0);
      const avB = b.quantity - (used.get(b.entryId) ?? 0);
      return fb - fa || Number(b.language === 'en') - Number(a.language === 'en') || Number(a.locationType === 'inbox') - Number(b.locationType === 'inbox') || avB - avA || a.locSort - b.locSort;
    });
    let need = line.quantity;
    for (const item of candidates) {
      if (need <= 0) break;
      const available = item.quantity - (used.get(item.entryId) ?? 0);
      const take = Math.min(available, need);
      if (take <= 0) continue;
      used.set(item.entryId, (used.get(item.entryId) ?? 0) + take);
      need -= take;
      picks.push({
        id: uuid(),
        lineIndex,
        name: item.name,
        scryfallId: item.scryfallId,
        sourceEntryId: item.entryId,
        locationType: item.locationType,
        locationId: item.locationId,
        finish: item.finish,
        condition: item.condition,
        language: item.language,
        quantity: take,
        pulled: false,
      });
    }
    states.push({ quantity: line.quantity, name: line.name, setCode: line.setCode, collectorNumber: line.collectorNumber, finish: line.finish, found: line.quantity - need });
    if (need > 0) missing.push({ quantity: need, name: line.name });
  });
  return { lines: states, picks, missing };
}

export interface PickGroup {
  locationType: LocationType;
  locationId: string;
  label: string;
  locSort: number;
  picks: PullPick[];
}

/** Groups picks by location in walking order: box → row → bag position, inbox last. */
export function groupPicks(picks: PullPick[], locInfo: (p: PullPick) => { label: string; locSort: number }): PickGroup[] {
  const groups = new Map<string, PickGroup>();
  for (const p of picks) {
    const key = `${p.locationType}:${p.locationId}`;
    let g = groups.get(key);
    if (!g) {
      const info = locInfo(p);
      g = { locationType: p.locationType, locationId: p.locationId, label: info.label, locSort: info.locSort, picks: [] };
      groups.set(key, g);
    }
    g.picks.push(p);
  }
  const list = [...groups.values()].sort((a, b) => a.locSort - b.locSort || a.label.localeCompare(b.label));
  for (const g of list) g.picks.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

/** Plain "qty name" lines for the missing list. */
export function formatMissing(missing: { quantity: number; name: string }[]): string {
  return missing.map((m) => `${m.quantity} ${m.name}`).join('\n');
}

export interface ReturnMove {
  entryId: string;
  quantity: number;
  destType: LocationType;
  destId: string;
}

/** Where each out entry goes when a deck is returned. */
export function planReturn(
  outEntries: { id: string; quantity: number; originLocationType?: LocationType; originLocationId?: string }[],
  existingBagIds: Set<string>,
  mode: 'original' | 'inbox',
): ReturnMove[] {
  return outEntries.map((e) => {
    if (mode === 'original' && e.originLocationType === 'binder') return { entryId: e.id, quantity: e.quantity, destType: 'binder' as const, destId: e.originLocationId || 'binder' };
    const canGoBack = mode === 'original' && e.originLocationType === 'bag' && e.originLocationId && existingBagIds.has(e.originLocationId);
    return canGoBack
      ? { entryId: e.id, quantity: e.quantity, destType: 'bag' as const, destId: e.originLocationId! }
      : { entryId: e.id, quantity: e.quantity, destType: 'inbox' as const, destId: 'inbox' };
  });
}

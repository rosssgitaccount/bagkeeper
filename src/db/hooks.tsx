import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getMeta } from './db';
import { getSettings } from './repo';
import { defaultSettings, type Bag, type Box, type CachedCard, type Entry, type PullList, type Settings } from './types';
import { buildIndex, type CollectionIndex } from '../search/engine';
import { computeSlotBags } from '../storage/slots';
import type { SlotBag } from '../storage/model';
import { formatLabel } from '../lib/labels';
import { bindersOf } from '../storage/binders';
import type { Thresholds } from '../storage/health';
import { planCoverage, type PlanCoverage } from '../decks/building';

export interface CollectionState {
  loaded: boolean;
  /** Cards you own (wishes are left out). */
  entries: Entry[];
  /** Cards you want: the wishlist, wanted cards planned in binder pockets, and planned cards of decks you're building. */
  wishes: Entry[];
  /** Cards you sold (not part of the collection any more). */
  sold: Entry[];
  /** For planned deck cards (by wish id): spare copies you own for it, and how many are still to get. */
  coverage: Map<string, PlanCoverage>;
  bags: Bag[];
  boxes: Box[];
  pullLists: PullList[];
  cards: Map<string, CachedCard>;
  settings: Settings;
  index: CollectionIndex;
  slots: SlotBag[];
  slotById: Map<string, SlotBag>;
  thresholds: Thresholds;
  /** Bag label by bag id (current label format). */
  labelOf: (bagId: string) => string;
  /** Scryfall ids in the collection that are not in the local card cache yet. */
  missingCardIds: string[];
}


const EMPTY_INDEX = buildIndex({ entries: [], cards: new Map(), bags: [], boxes: [], pullLists: [], labelFormat: '' });

const CollectionContext = createContext<CollectionState | null>(null);

export function CollectionProvider({ children }: { children: ReactNode }) {
  const raw = useLiveQuery(async () => {
    const [all, bags, boxes, pullLists, settings] = await Promise.all([db.entries.toArray(), db.bags.toArray(), db.boxes.toArray(), db.pullLists.toArray(), getSettings()]);
    const ids = [...new Set(all.map((e) => e.scryfallId))];
    const entries = all.filter((e) => e.locationType !== 'wish' && e.locationType !== 'sold');
    const wishes = all.filter((e) => e.locationType === 'wish');
    const sold = all.filter((e) => e.locationType === 'sold');
    const cardList = await db.cardCache.bulkGet(ids);
    const cards = new Map<string, CachedCard>();
    const missing: string[] = [];
    cardList.forEach((c, i) => (c ? cards.set(c.id, c) : missing.push(ids[i])));
    return { entries, wishes, sold, bags, boxes, pullLists, settings, cards, missing };
  });

  const value = useMemo<CollectionState>(() => {
    const settings = raw?.settings ?? defaultSettings();
    const entries = raw?.entries ?? [];
    const wishes = raw?.wishes ?? [];
    const sold = raw?.sold ?? [];
    const bags = raw?.bags ?? [];
    const boxes = raw?.boxes ?? [];
    const pullLists = raw?.pullLists ?? [];
    const cards = raw?.cards ?? new Map<string, CachedCard>();
    const index = raw ? buildIndex({ entries, cards, bags, boxes, pullLists, labelFormat: settings.labelFormat, binderNames: new Map(bindersOf(settings).map((b) => [b.id, b.name])) }) : EMPTY_INDEX;
    const slots = computeSlotBags(bags, boxes, entries, settings.defaultCapacity);
    const boxById = new Map(boxes.map((b) => [b.id, b]));
    const bagById = new Map(bags.map((b) => [b.id, b]));
    return {
      loaded: Boolean(raw),
      entries,
      wishes,
      sold,
      coverage: planCoverage(wishes, entries, cards, pullLists),
      bags,
      boxes,
      pullLists,
      cards,
      settings,
      index,
      slots,
      slotById: new Map(slots.map((s) => [s.id, s])),
      thresholds: { lowPct: settings.lowPct, nearlyFullPct: settings.nearlyFullPct, countPulledAsInBag: settings.countPulledAsInBag },
      labelOf: (bagId: string) => {
        const bag = bagById.get(bagId);
        if (!bag) return '?';
        return formatLabel(settings.labelFormat, boxById.get(bag.boxId)?.number ?? 0, bag.row, bag.position);
      },
      missingCardIds: raw?.missing ?? [],
    };
  }, [raw]);

  return <CollectionContext.Provider value={value}>{children}</CollectionContext.Provider>;
}

export function useCollection(): CollectionState {
  const ctx = useContext(CollectionContext);
  if (!ctx) throw new Error('useCollection must be used inside <CollectionProvider>');
  return ctx;
}

/** Device-local value from the meta table (live). */
export function useMeta<T>(key: string, fallback: T): T {
  const v = useLiveQuery(() => getMeta<T>(key, fallback), [key]);
  return v === undefined ? fallback : v;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** useState persisted in sessionStorage (keeps search/browse state when navigating back). */
export function useSessionState<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const s = sessionStorage.getItem(`bk:${key}`);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(`bk:${key}`, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }, [key, value]);
  return [value, setValue];
}

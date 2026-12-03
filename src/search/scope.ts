// Where Search and Browse look: every storage area (bags, Inbox, each binder, each deck, each cube,
// pull lists) can be ticked on or off. Kept on the device as a list of areas left out; "deck:*" leaves
// out every deck (including ones added later), likewise "cube:*" and "binder:*".
import { useSyncExternalStore } from 'react';
import type { PullList } from '../db/types';
import type { CollectionIndex } from './engine';
import type { SearchItem } from './matcher';
import { isCube } from '../decks/cube';

export type AreaGroup = 'bags' | 'inbox' | 'binder' | 'deck' | 'cube' | 'pulls';

export interface Area {
  key: string;
  group: AreaGroup;
  label: string;
  cards: number;
}

export function areaOf(item: SearchItem, pullById: Map<string, PullList>): string {
  const e = item.entry;
  if (e.locationType === 'bag') return 'bags';
  if (e.locationType === 'binder') return `binder:${e.locationId}`;
  if (e.locationType === 'out') {
    const list = pullById.get(e.locationId);
    if (list?.kind === 'deck') return `${isCube(list) ? 'cube' : 'deck'}:${list.id}`;
    return 'pulls';
  }
  return 'inbox';
}

export const groupOf = (key: string): AreaGroup => key.split(':')[0] as AreaGroup;

export function isAreaOn(key: string, exclude: string[]): boolean {
  return !exclude.includes(key) && !exclude.includes(`${groupOf(key)}:*`);
}

/** Every area that holds cards, with how many: bags, Inbox, binders, decks, cubes, pull lists. */
export function listAreas(index: CollectionIndex, pullLists: PullList[], binderNames: Map<string, string>): Area[] {
  const pullById = new Map(pullLists.map((p) => [p.id, p]));
  const counts = new Map<string, number>();
  for (const i of index.items) {
    const k = areaOf(i, pullById);
    counts.set(k, (counts.get(k) ?? 0) + i.entry.quantity);
  }
  const label = (k: string) => {
    const [g, id] = k.split(':');
    if (g === 'bags') return 'Bags';
    if (g === 'inbox') return 'Inbox';
    if (g === 'pulls') return 'Pulled out for pull lists';
    if (g === 'binder') return binderNames.get(id) ?? 'Binder';
    return pullById.get(id)?.name ?? 'Deck';
  };
  const order: AreaGroup[] = ['bags', 'inbox', 'binder', 'deck', 'cube', 'pulls'];
  return [...counts]
    .map(([key, cards]) => ({ key, group: groupOf(key), label: label(key), cards }))
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || a.label.localeCompare(b.label));
}

/** Ticking one area on or off. */
export function toggleArea(exclude: string[], key: string, areas: Area[]): string[] {
  const group = groupOf(key);
  const wild = `${group}:*`;
  if (isAreaOn(key, exclude)) return [...exclude, key];
  if (exclude.includes(wild)) {
    // The whole group was off: turn just this one on (the rest of the group stays off).
    const others = areas.filter((a) => a.group === group && a.key !== key).map((a) => a.key);
    return [...exclude.filter((k) => k !== wild && groupOf(k) !== group), ...others];
  }
  return exclude.filter((k) => k !== key);
}

/** Ticking a whole group (all decks, all cubes, all binders) on or off. */
export function toggleGroup(exclude: string[], group: AreaGroup, areas: Area[]): string[] {
  const keys = areas.filter((a) => a.group === group).map((a) => a.key);
  const allOn = keys.every((k) => isAreaOn(k, exclude));
  const rest = exclude.filter((k) => groupOf(k) !== group);
  return allOn ? [...rest, `${group}:*`] : rest;
}

export const SCOPE_PRESETS: { label: string; exclude: string[] }[] = [
  { label: 'Everything', exclude: [] },
  { label: 'Everything except decks', exclude: ['deck:*'] },
  { label: 'Everything except decks and cubes', exclude: ['deck:*', 'cube:*'] },
  { label: 'Just bags, Inbox and binders', exclude: ['deck:*', 'cube:*', 'pulls'] },
];

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));

/** "Everything", "Everything except decks", or "5 of 9 places". */
export function describeScope(exclude: string[], areas: Area[]): string {
  const preset = SCOPE_PRESETS.find((p) => sameSet(p.exclude, exclude));
  if (preset) return preset.label;
  const on = areas.filter((a) => isAreaOn(a.key, exclude)).length;
  return on === areas.length ? 'Everything' : `${on} of ${areas.length} places`;
}

/** The index with only the items in the areas that are on (the same index when everything is on). */
export function scopeIndex(index: CollectionIndex, exclude: string[], pullLists: PullList[]): CollectionIndex {
  if (!exclude.length) return index;
  const pullById = new Map(pullLists.map((p) => [p.id, p]));
  return { ...index, items: index.items.filter((i) => isAreaOn(areaOf(i, pullById), exclude)) };
}

// Shared by Search and Browse, kept on the device.
const NONE: string[] = [];
const KEY = 'bk:search.exclude';
const listeners = new Set<() => void>();
let current: string[] | null = null;
function read(): string[] {
  if (current) return current;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    current = Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    current = [];
  }
  return current;
}
export function setSearchExclude(v: string[]) {
  current = v;
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}
export function useSearchExclude(): [string[], (v: string[]) => void] {
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => NONE,
  );
  return [v, setSearchExclude];
}

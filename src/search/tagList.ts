// Lists to pick from in the Browse filters: every Scryfall Tagger tag (published with the app each week by
// scripts/fetch-scryfall-tags.mjs) and Scryfall's keyword abilities. Saved on the device for offline use.
import { useEffect, useState } from 'react';
import { getMeta, setMeta } from '../db/db';
import { scryfall } from '../scryfall/client';

export interface TagLists {
  function: string[];
  art: string[];
}

const TAGS_KEY = 'scryfallTagList';
const KEYWORDS_KEY = 'scryfallKeywords';
const DAY = 24 * 60 * 60 * 1000;

let tagSession: Promise<TagLists | null> | null = null;
let keywordSession: Promise<string[] | null> | null = null;

async function fetchTags(): Promise<TagLists | null> {
  const res = await fetch(`${import.meta.env.BASE_URL}tags/scryfall-tags.json`, { cache: 'no-cache' });
  if (!res.ok) return null;
  const data = (await res.json()) as { v?: number } & Partial<TagLists>;
  if (data?.v !== 1 || !data.function?.length || !data.art?.length) return null;
  const lists = { function: data.function, art: data.art };
  await setMeta(TAGS_KEY, lists);
  return lists;
}

async function fetchKeywords(): Promise<string[] | null> {
  const saved = await getMeta<{ at: number; list: string[] } | null>(KEYWORDS_KEY, null);
  if (saved && Date.now() - saved.at < 7 * DAY) return saved.list;
  const [abilities, actions] = await Promise.all([
    scryfall.request<{ data: string[] }>('/catalog/keyword-abilities'),
    scryfall.request<{ data: string[] }>('/catalog/keyword-actions'),
  ]);
  const list = [...new Set([...(abilities?.data ?? []), ...(actions?.data ?? [])])].sort((a, b) => a.localeCompare(b));
  if (!list.length) return saved?.list ?? null;
  await setMeta(KEYWORDS_KEY, { at: Date.now(), list });
  return list;
}

/** Every Scryfall tag name: the copy on this device straight away, then the published one (once a session). */
export function useScryfallTagLists(enabled: boolean): { lists: TagLists | null; failed: boolean } {
  const [lists, setLists] = useState<TagLists | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void getMeta<TagLists | null>(TAGS_KEY, null).then((saved) => alive && saved && setLists((l) => l ?? saved));
    tagSession ??= fetchTags().catch(() => null);
    void tagSession.then((fresh) => {
      if (!alive) return;
      if (fresh) setLists(fresh);
      else {
        tagSession = null;
        setLists((l) => {
          if (!l) setFailed(true);
          return l;
        });
      }
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return { lists, failed };
}

/** Scryfall's keyword abilities and actions (Flying, Ward, Scry, …). */
export function useKeywordList(enabled: boolean): string[] | null {
  const [list, setList] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    keywordSession ??= fetchKeywords().catch(() => null);
    void keywordSession.then((l) => {
      if (!alive) return;
      if (l) setList(l);
      else keywordSession = null;
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return list;
}

/** Names matching a search: starts-with first, then contains; dashes and spaces are interchangeable. */
export function searchNames(all: string[], q: string, limit = 80): string[] {
  const n = q.trim().toLowerCase().replace(/\s+/g, '-');
  if (!n) return [];
  const loose = (s: string) => s.toLowerCase().replace(/\s+/g, '-');
  const starts: string[] = [];
  const contains: string[] = [];
  for (const name of all) {
    const l = loose(name);
    if (l.startsWith(n)) starts.push(name);
    else if (l.includes(n)) contains.push(name);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
}

const SUBTYPES_KEY = 'scryfallSubtypes';
const SUBTYPE_CATALOGS = ['creature-types', 'land-types', 'artifact-types', 'enchantment-types', 'planeswalker-types', 'spell-types', 'battle-types'];
let subtypeSession: Promise<string[] | null> | null = null;

async function fetchSubtypes(): Promise<string[] | null> {
  const saved = await getMeta<{ at: number; list: string[] } | null>(SUBTYPES_KEY, null);
  if (saved && Date.now() - saved.at < 7 * DAY) return saved.list;
  const lists = await Promise.all(SUBTYPE_CATALOGS.map((c) => scryfall.request<{ data: string[] }>(`/catalog/${c}`).catch(() => null)));
  const list = [...new Set(lists.flatMap((l) => l?.data ?? []))].sort((a, b) => a.localeCompare(b));
  if (!list.length) return saved?.list ?? null;
  await setMeta(SUBTYPES_KEY, { at: Date.now(), list });
  return list;
}

/** Every subtype Scryfall knows (creature types, land types, Equipment, Aura, …). */
export function useSubtypeList(enabled: boolean): string[] | null {
  const [list, setList] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    subtypeSession ??= fetchSubtypes().catch(() => null);
    void subtypeSession.then((l) => {
      if (!alive) return;
      if (l) setList(l);
      else subtypeSession = null;
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return list;
}

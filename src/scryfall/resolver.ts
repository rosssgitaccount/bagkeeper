import type { CachedCard } from '../db/types';
import type { ImportRow } from '../import/types';
import { frontFace, nameKey } from '../lib/text';
import type { ScryfallClient } from './client';
import type { CardIdentifier, ScryfallCard } from './types';

export type MatchStatus = 'exact' | 'fuzzy' | 'unresolved';

export interface ResolvedRow {
  row: ImportRow;
  card?: CachedCard;
  status: MatchStatus;
  /** Matched by name only, so the printing is Scryfall's default and may need picking. */
  printingGuessed?: boolean;
  note?: string;
}

export interface ResolverDeps {
  client: ScryfallClient;
  /** Look up cached cards by id. */
  getCached: (ids: string[]) => Promise<(CachedCard | undefined)[]>;
  /** Look up a cached card by set + collector number. */
  getCachedByPrint?: (set: string, cn: string) => Promise<CachedCard | undefined>;
  /** Persist fetched cards; returns them in cache shape. */
  store: (cards: ScryfallCard[]) => Promise<CachedCard[]>;
  /** Map a set name to a set code (optional). */
  setCodeForName?: (name: string) => Promise<string | undefined>;
  onProgress?: (done: number, total: number, phase: string) => void;
}

function identKey(i: CardIdentifier): string {
  if ('id' in i) return `id:${i.id.toLowerCase()}`;
  if ('collector_number' in i) return `cn:${i.set.toLowerCase()}|${i.collector_number.toLowerCase()}`;
  return `nm:${nameKey(i.name)}|${(i.set ?? '').toLowerCase()}`;
}

function cardMatchesKeys(c: CachedCard): string[] {
  const keys = [`id:${c.id}`, `cn:${c.set}|${c.collector_number.toLowerCase()}`];
  const names = new Set([nameKey(c.name), ...(c.card_faces ?? []).map((f) => nameKey(f.name))]);
  for (const n of names) keys.push(`nm:${n}|${c.set}`, `nm:${n}|`);
  return keys;
}

/**
 * Resolves parsed import rows to Scryfall cards:
 *  1. Scryfall ID → 2. set + collector number → 3. name (+ set) via /cards/collection (batches of 75),
 *  4. leftovers through /cards/named?fuzzy=. Cached cards are used without a network call.
 */
export async function resolveRows(rows: ImportRow[], deps: ResolverDeps): Promise<ResolvedRow[]> {
  const results: ResolvedRow[] = rows.map((row) => ({ row, status: 'unresolved' }));
  const progress = (done: number, total: number, phase: string) => deps.onProgress?.(done, total, phase);

  // Map set names to codes where needed.
  if (deps.setCodeForName) {
    for (const r of rows) {
      if (!r.setCode && r.setName) {
        try {
          r.setCode = await deps.setCodeForName(r.setName);
        } catch {
          /* offline: ignore */
        }
      }
    }
  }

  // 1. cache hits by id
  const idRows = results.filter((r) => r.row.scryfallId);
  if (idRows.length) {
    const cached = await deps.getCached(idRows.map((r) => r.row.scryfallId!));
    idRows.forEach((r, i) => {
      if (cached[i]) Object.assign(r, { card: cached[i], status: 'exact' });
    });
  }
  // cache hits by set + collector number
  if (deps.getCachedByPrint) {
    for (const r of results) {
      if (!r.card && !r.row.scryfallId && r.row.setCode && r.row.collectorNumber) {
        const c = await deps.getCachedByPrint(r.row.setCode, r.row.collectorNumber);
        if (c) Object.assign(r, { card: c, status: 'exact' });
      }
    }
  }

  const identifierFor = (r: ResolvedRow, pass: 1 | 2): CardIdentifier | null => {
    const row = r.row;
    if (pass === 1) {
      if (row.scryfallId) return { id: row.scryfallId };
      if (row.setCode && row.collectorNumber) return { set: row.setCode, collector_number: row.collectorNumber };
      if (row.name) return row.setCode ? { name: frontFace(row.name), set: row.setCode } : { name: frontFace(row.name) };
      return null;
    }
    // pass 2: fall back to the bare name
    if (!row.name) return null;
    return { name: frontFace(row.name) };
  };

  const tried = new Set<string>();
  for (const pass of [1, 2] as const) {
    const pending = results.filter((r) => !r.card);
    if (!pending.length) break;
    const idents = new Map<string, CardIdentifier>();
    const rowKeys = new Map<ResolvedRow, string>();
    for (const r of pending) {
      const ident = identifierFor(r, pass);
      if (!ident) continue;
      const key = identKey(ident);
      if (tried.has(key)) continue;
      idents.set(key, ident);
      rowKeys.set(r, key);
    }
    if (!idents.size) continue;
    for (const k of idents.keys()) tried.add(k);
    const list = [...idents.values()];
    const res = await deps.client.collection(list, (d, t) => progress(d, t, pass === 1 ? 'Matching cards' : 'Retrying by name'));
    const stored = await deps.store(res.data);
    const byKey = new Map<string, CachedCard>();
    for (const c of stored) for (const k of cardMatchesKeys(c)) if (!byKey.has(k)) byKey.set(k, c);
    for (const [r, key] of rowKeys) {
      const c = byKey.get(key);
      if (!c) continue;
      const byName = key.startsWith('nm:');
      r.card = c;
      r.status = 'exact';
      if (byName) {
        r.printingGuessed = !r.row.setCode || pass === 2;
        if (pass === 2 && (r.row.scryfallId || r.row.setCode)) r.note = 'Printing not found; matched by name';
      }
    }
  }

  // 4. fuzzy name lookups for anything left
  const left = results.filter((r) => !r.card && r.row.name);
  let done = 0;
  const fuzzyCache = new Map<string, ScryfallCard | null>();
  for (const r of left) {
    const q = frontFace(r.row.name);
    let card = fuzzyCache.get(q.toLowerCase());
    if (card === undefined) {
      try {
        card = await deps.client.named(q);
      } catch {
        card = null;
      }
      fuzzyCache.set(q.toLowerCase(), card);
    }
    done++;
    progress(done, left.length, 'Fuzzy matching');
    if (card) {
      const [c] = await deps.store([card]);
      r.card = c;
      r.status = 'fuzzy';
      r.printingGuessed = true;
      r.note = `Matched "${r.row.name}" to "${c.name}"`;
    }
  }
  return results;
}

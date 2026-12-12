import Papa from 'papaparse';
import { db, SCHEMA_VERSION } from './db';
import { write } from './write';
import type { Bag, Box, CachedCard, Entry, HistoryItem, ImportBatch, PullList, Settings, SyncedTable } from './types';
import { formatLabel } from '../lib/labels';
import { getSettings } from './repo';
import { setSearchExclude } from '../search/scope';

export interface BackupTables {
  boxes: Box[];
  bags: Bag[];
  entries: Entry[];
  cardCache: CachedCard[];
  importBatches: ImportBatch[];
  pullLists: PullList[];
  settings: Settings[];
  history: HistoryItem[];
}

export interface BackupFile {
  app: 'bagkeeper';
  schemaVersion: number;
  exportedAt: string;
  tables: BackupTables;
}

const SYNCED_IN_BACKUP: (keyof BackupTables & SyncedTable)[] = ['boxes', 'bags', 'entries', 'importBatches', 'pullLists', 'settings', 'history'];

const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export async function exportBackup(): Promise<BackupFile> {
  const [boxes, bags, entries, cardCache, importBatches, pullLists, settings, history] = await Promise.all([
    db.boxes.toArray(),
    db.bags.toArray(),
    db.entries.toArray(),
    db.cardCache.toArray(),
    db.importBatches.toArray(),
    db.pullLists.toArray(),
    db.settings.toArray(),
    db.history.toArray(),
  ]);
  return {
    app: 'bagkeeper',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tables: {
      boxes: byId(boxes),
      bags: byId(bags),
      entries: byId(entries),
      cardCache: byId(cardCache),
      importBatches: byId(importBatches),
      pullLists: byId(pullLists),
      settings: byId(settings),
      history: byId(history),
    },
  };
}

export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const b = data as Partial<BackupFile>;
  if (!b || b.app !== 'bagkeeper' || typeof b.schemaVersion !== 'number' || !b.tables) throw new Error('This is not a Bagkeeper backup file.');
  if (b.schemaVersion > SCHEMA_VERSION) throw new Error(`This backup is from a newer version of Bagkeeper (schema ${b.schemaVersion}). Update the app first.`);
  const tables = b.tables as Partial<BackupTables>;
  for (const key of ['boxes', 'bags', 'entries', 'cardCache', 'importBatches', 'pullLists', 'settings', 'history'] as const) {
    if (tables[key] !== undefined && !Array.isArray(tables[key])) throw new Error(`Backup table "${key}" is malformed.`);
    if (!tables[key]) (tables as Record<string, unknown[]>)[key] = [];
    const bad = (tables[key] as unknown[]).findIndex((r) => !r || typeof r !== 'object' || typeof (r as { id?: unknown }).id !== 'string' || !(r as { id: string }).id);
    if (bad >= 0) throw new Error(`Backup table "${key}" has a damaged row (number ${bad + 1}). Nothing was restored.`);
    if (key !== 'cardCache') for (const r of tables[key] as { updatedAt?: unknown }[]) if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt)) r.updatedAt = 0;
  }
  return b as BackupFile;
}

export interface RestoreSummary {
  boxes: number;
  bags: number;
  entries: number;
  cards: number;
}

/**
 * Restores a backup.
 *  - replace: the database becomes exactly the backup (rows not in it are deleted).
 *  - merge: rows are added; when an id exists in both, the newer updatedAt wins.
 * @param restamp give restored rows a fresh updatedAt so they win over older cloud copies when syncing.
 */
export async function importBackup(file: BackupFile, mode: 'replace' | 'merge', restamp = false): Promise<RestoreSummary> {
  const t = file.tables;
  await write(async (w) => {
    if (mode === 'replace') {
      for (const table of SYNCED_IN_BACKUP) {
        const keep = new Set((t[table] as { id: string }[]).map((r) => r.id));
        const existing = (await db.syncedTable(table).toCollection().primaryKeys()) as string[];
        await w.bulkRemove(table, existing.filter((id) => !keep.has(id)));
        await w.bulkPut(table, t[table] as { id: string; updatedAt: number }[], !restamp);
      }
      await db.cardCache.clear();
      await db.cardCache.bulkPut(t.cardCache);
      return;
    }
    // merge
    const localBoxes = await db.boxes.toArray();
    const usedNumbers = new Set(localBoxes.map((b) => b.number));
    const localBoxIds = new Set(localBoxes.map((b) => b.id));
    const boxes = t.boxes.map((b) => {
      if (localBoxIds.has(b.id) || !usedNumbers.has(b.number)) {
        usedNumbers.add(b.number);
        return b;
      }
      let n = 1;
      while (usedNumbers.has(n)) n++;
      usedNumbers.add(n);
      return { ...b, number: n, name: b.name === `Box ${b.number}` ? `Box ${n}` : b.name, updatedAt: Math.max(b.updatedAt, Date.now()) };
    });
    const merged: Record<string, { id: string; updatedAt: number }[]> = { ...t, boxes } as unknown as Record<string, { id: string; updatedAt: number }[]>;
    for (const table of SYNCED_IN_BACKUP) {
      const rows = merged[table];
      const locals = (await db.syncedTable(table).bulkGet(rows.map((r) => r.id))) as ({ updatedAt: number } | undefined)[];
      const newer = rows.filter((r, i) => !locals[i] || (r.updatedAt ?? 0) > (locals[i]!.updatedAt ?? 0));
      await w.bulkPut(table, newer, !restamp);
    }
    const cards = await db.cardCache.bulkGet(t.cardCache.map((c) => c.id));
    await db.cardCache.bulkPut(t.cardCache.filter((c, i) => !cards[i] || c.fetchedAt > cards[i]!.fetchedAt));
  });
  return { boxes: t.boxes.length, bags: t.bags.length, entries: t.entries.length, cards: t.cardCache.length };
}

// ---------------------------------------------------------------- CSV exports

const MOX_COND: Record<string, string> = { NM: 'Near Mint', LP: 'Lightly Played', MP: 'Moderately Played', HP: 'Heavily Played', DMG: 'Damaged' };
const MANABOX_COND: Record<string, string> = { NM: 'near_mint', LP: 'lightly_played', MP: 'moderately_played', HP: 'heavily_played', DMG: 'damaged' };
const LANG_NAME: Record<string, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ja: 'Japanese', ko: 'Korean', ru: 'Russian',
  zhs: 'Chinese Simplified', zht: 'Chinese Traditional', he: 'Hebrew', la: 'Latin', grc: 'Ancient Greek', ar: 'Arabic', sa: 'Sanskrit', ph: 'Phyrexian',
};

async function exportData() {
  const [all, bags, boxes, settings] = await Promise.all([db.entries.toArray(), db.bags.toArray(), db.boxes.toArray(), getSettings()]);
  // Exports list cards you own; wishes aren't (they stay in the full backup).
  const entries = all.filter((e) => e.locationType !== 'wish' && e.locationType !== 'sold');
  const cards = new Map((await db.cardCache.bulkGet([...new Set(entries.map((e) => e.scryfallId))])).filter(Boolean).map((c) => [c!.id, c!]));
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const bagLabel = new Map(bags.map((b) => [b.id, formatLabel(settings.labelFormat, boxById.get(b.boxId)?.number ?? 0, b.row, b.position)]));
  return { entries, cards, bagLabel };
}

/** Moxfield collection CSV (cards aggregated across locations). */
export async function exportMoxfieldCsv(): Promise<string> {
  const { entries, cards } = await exportData();
  const agg = new Map<string, { e: Entry; qty: number; tags: Set<string> }>();
  for (const e of entries) {
    const k = [e.scryfallId, e.finish, e.condition, e.language].join('|');
    const a = agg.get(k) ?? { e, qty: 0, tags: new Set<string>() };
    a.qty += e.quantity;
    e.tags.forEach((t) => a.tags.add(t));
    agg.set(k, a);
  }
  const rows = [...agg.values()].map(({ e, qty, tags }) => {
    const c = cards.get(e.scryfallId);
    return {
      Count: qty,
      'Tradelist Count': tags.has('trade') ? qty : 0,
      Name: c?.name ?? '',
      Edition: c?.set ?? '',
      Condition: MOX_COND[e.condition] ?? 'Near Mint',
      Language: LANG_NAME[e.language] ?? 'English',
      Foil: e.finish === 'nonfoil' ? '' : e.finish,
      Tags: [...tags].join(','),
      'Last Modified': new Date(e.updatedAt).toISOString().replace('T', ' ').slice(0, 19),
      'Collector Number': c?.collector_number ?? '',
      Alter: 'False',
      Proxy: 'False',
      'Purchase Price': e.purchasePrice ?? '',
    };
  });
  return Papa.unparse(rows, { quotes: true });
}

/** ManaBox-compatible CSV, one row per stack, with the bag label as the binder name. */
export async function exportManaBoxCsv(): Promise<string> {
  const { entries, cards, bagLabel } = await exportData();
  const rows = entries.map((e) => {
    const c = cards.get(e.scryfallId);
    return {
      Name: c?.name ?? '',
      'Set code': c?.set?.toUpperCase() ?? '',
      'Set name': c?.set_name ?? '',
      'Collector number': c?.collector_number ?? '',
      Foil: e.finish === 'nonfoil' ? 'normal' : e.finish,
      Rarity: c?.rarity ?? '',
      Quantity: e.quantity,
      'ManaBox ID': '',
      'Scryfall ID': e.scryfallId,
      'Purchase price': e.purchasePrice ?? '',
      Misprint: 'false',
      Altered: 'false',
      Condition: MANABOX_COND[e.condition] ?? 'near_mint',
      Language: e.language,
      'Purchase price currency': 'USD',
      'Binder Name': e.locationType === 'bag' ? bagLabel.get(e.locationId) ?? '' : e.locationType === 'inbox' ? 'Inbox' : e.locationType === 'binder' ? 'Binder' : 'Out',
    };
  });
  return Papa.unparse(rows);
}

/** Wipes every local table. */
/**
 * Removes the collection from this device: the database, plus what the app keeps in the browser about it
 * (a Quick Add list in progress, searches, which places to search, view choices). The theme stays.
 */
export async function clearLocalDatabase(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
  });
  for (const store of [globalThis.localStorage, globalThis.sessionStorage]) {
    try {
      for (const k of Object.keys(store)) if (k.startsWith('bk:') || k === 'nav.open') store.removeItem(k);
    } catch {
      /* storage blocked */
    }
  }
  setSearchExclude([]);
}

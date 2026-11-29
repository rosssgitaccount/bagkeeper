import Dexie, { type Table } from 'dexie';
import type {
  Bag,
  Box,
  CachedCard,
  Entry,
  HistoryItem,
  ImportBatch,
  MetaRow,
  OutboxItem,
  PullList,
  Settings,
  SyncedTable,
  Tombstone,
} from './types';

export const SCHEMA_VERSION = 1;

export class BagkeeperDB extends Dexie {
  boxes!: Table<Box, string>;
  bags!: Table<Bag, string>;
  entries!: Table<Entry, string>;
  cardCache!: Table<CachedCard, string>;
  importBatches!: Table<ImportBatch, string>;
  pullLists!: Table<PullList, string>;
  settings!: Table<Settings, string>;
  history!: Table<HistoryItem, string>;
  outbox!: Table<OutboxItem, string>;
  tombstones!: Table<Tombstone, string>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'bagkeeper') {
    super(name);
    this.version(SCHEMA_VERSION).stores({
      boxes: 'id, number, updatedAt',
      bags: 'id, boxId, [boxId+row+position], updatedAt',
      entries: 'id, scryfallId, [locationType+locationId], locationId, importBatchId, originLocationId, updatedAt',
      cardCache: 'id, name, oracle_id, [set+collector_number], fetchedAt',
      importBatches: 'id, date, updatedAt',
      pullLists: 'id, createdAt, updatedAt',
      settings: 'id',
      history: 'id, at',
      outbox: 'key, updatedAt',
      tombstones: 'key, deletedAt',
      meta: 'key',
    });
  }

  syncedTable(name: SyncedTable): Table<{ id: string; updatedAt: number }, string> {
    return this.table(name);
  }
}

export const db = new BagkeeperDB();

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

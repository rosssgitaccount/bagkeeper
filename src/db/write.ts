import { db } from './db';
import { SYNCED_TABLES, type HistoryChange, type HistoryItem, type SyncedTable } from './types';
import { uuid } from '../lib/ids';

export const HISTORY_LIMIT = 50;

type Row = { id: string; updatedAt: number };

type Listener = () => void;
const listeners = new Set<Listener>();

/** Subscribe to "a local write happened" (used by the sync engine to schedule a push). */
export function onLocalWrite(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emitLocalWrite() {
  for (const fn of listeners) {
    try {
      fn();
    } catch (err) {
      console.warn('local write listener failed', err);
    }
  }
}

/**
 * Collects every change made inside a write transaction: stamps updatedAt, queues the row in the
 * sync outbox, keeps tombstones for deletes, and records before-states for undo.
 */
export class WriteContext {
  readonly changes: HistoryChange[] = [];
  private readonly seen = new Set<string>();
  readonly now: number;

  constructor(private readonly record: boolean) {
    this.now = Date.now();
  }

  private stamp(prev: Row | undefined): number {
    return prev && prev.updatedAt >= this.now ? prev.updatedAt + 1 : this.now;
  }

  private remember(table: SyncedTable, id: string, before: unknown | undefined) {
    if (!this.record) return;
    const key = `${table}:${id}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.changes.push({ table, id, before: before === undefined ? null : structuredCloneSafe(before) });
  }

  async get<T extends Row>(table: SyncedTable, id: string): Promise<T | undefined> {
    return (await db.syncedTable(table).get(id)) as T | undefined;
  }

  async put<T extends Row>(table: SyncedTable, row: T): Promise<T> {
    const [out] = await this.bulkPut(table, [row]);
    return out;
  }

  /**
   * @param keepStamp keep each row's own updatedAt (used when restoring a backup verbatim).
   */
  async bulkPut<T extends Row>(table: SyncedTable, rows: T[], keepStamp = false): Promise<T[]> {
    if (!rows.length) return rows;
    const t = db.syncedTable(table);
    const prevs = (await t.bulkGet(rows.map((r) => r.id))) as (Row | undefined)[];
    const stamped = rows.map((r, i) => {
      this.remember(table, r.id, prevs[i]);
      return keepStamp ? r : { ...r, updatedAt: this.stamp(prevs[i]) };
    });
    await t.bulkPut(stamped);
    await db.outbox.bulkPut(
      stamped.map((r) => ({ key: `${table}:${r.id}`, table, rowId: r.id, updatedAt: r.updatedAt, deleted: false })),
    );
    await db.tombstones.bulkDelete(stamped.map((r) => `${table}:${r.id}`));
    return stamped;
  }

  async update<T extends Row>(table: SyncedTable, id: string, patch: Partial<T>): Promise<T | undefined> {
    const prev = await this.get<T>(table, id);
    if (!prev) return undefined;
    return this.put(table, { ...prev, ...patch });
  }

  async remove(table: SyncedTable, id: string): Promise<void> {
    await this.bulkRemove(table, [id]);
  }

  async bulkRemove(table: SyncedTable, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const t = db.syncedTable(table);
    const prevs = (await t.bulkGet(ids)) as (Row | undefined)[];
    const existing: { id: string; prev: Row }[] = [];
    ids.forEach((id, i) => {
      const p = prevs[i];
      if (p) existing.push({ id, prev: p });
    });
    if (!existing.length) return;
    for (const { id, prev } of existing) this.remember(table, id, prev);
    await t.bulkDelete(existing.map((e) => e.id));
    const deletedAt = this.now;
    await db.tombstones.bulkPut(existing.map((e) => ({ key: `${table}:${e.id}`, table, rowId: e.id, deletedAt: this.stamp(e.prev) })));
    await db.outbox.bulkPut(
      existing.map((e) => ({ key: `${table}:${e.id}`, table, rowId: e.id, updatedAt: Math.max(deletedAt, this.stamp(e.prev)), deleted: true })),
    );
  }
}

function structuredCloneSafe<T>(v: T): T {
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v)) as T;
}

export const WRITE_TABLES = [...SYNCED_TABLES, 'outbox', 'tombstones', 'meta'] as const;

export interface WriteOptions {
  /** Label shown in the undo history. When omitted, the change is not added to history. */
  label?: string;
  kind?: string;
}

/** Runs fn in a single read-write transaction over all synced tables. */
export async function write<T>(fn: (w: WriteContext) => Promise<T>, opts: WriteOptions = {}): Promise<T> {
  const recording = Boolean(opts.label);
  const result = await db.transaction('rw', [...WRITE_TABLES, 'cardCache'], async () => {
    const w = new WriteContext(recording);
    const value = await fn(w);
    if (recording && w.changes.length) {
      // Strictly after the previous change, so two changes in the same millisecond still undo newest first.
      const newest = (await db.history.orderBy('at').last())?.at ?? 0;
      const item: HistoryItem = {
        id: uuid(),
        at: Math.max(w.now, newest + 1),
        label: opts.label!,
        kind: opts.kind ?? 'action',
        changes: w.changes,
        updatedAt: w.now,
      };
      const historyWriter = new WriteContext(false);
      await historyWriter.put('history', item);
      const all = await db.history.orderBy('at').reverse().primaryKeys();
      if (all.length > HISTORY_LIMIT) await historyWriter.bulkRemove('history', all.slice(HISTORY_LIMIT));
    }
    return value;
  });
  emitLocalWrite();
  return result;
}

/** Reverts a history item by restoring each recorded before-state. */
export async function undoHistory(historyId: string): Promise<boolean> {
  const item = await db.history.get(historyId);
  if (!item || item.undone) return false;
  await write(async (w) => {
    for (const change of [...item.changes].reverse()) {
      if (change.before === null) await w.remove(change.table, change.id);
      else await w.put(change.table, change.before as Row);
    }
    await w.put('history', { ...item, undone: true });
  });
  return true;
}

/** Undo the most recent action that has not been undone. */
export async function undoLast(): Promise<HistoryItem | undefined> {
  const items = await db.history.orderBy('at').reverse().toArray();
  const last = items.find((i) => !i.undone);
  if (!last) return undefined;
  await undoHistory(last.id);
  return last;
}

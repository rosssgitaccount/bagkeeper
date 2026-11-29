import type { SyncedTable } from '../db/types';

/** A row as stored in Supabase. `data` holds the full local row (including its updatedAt). */
export interface RemoteRow {
  id: string;
  data: ({ id: string; updatedAt: number } & Record<string, unknown>) | null;
  updated_at: string;
  deleted: boolean;
  user_id?: string;
}

export type LocalRow = { id: string; updatedAt: number } & Record<string, unknown>;

/** Client timestamp of a remote row (the LWW clock). */
export function remoteStamp(r: RemoteRow): number {
  const s = r.data?.updatedAt;
  if (typeof s === 'number') return s;
  return Date.parse(r.updated_at) || 0;
}

export type Decision = 'put' | 'delete' | 'skip';

/**
 * Last-write-wins per row by updatedAt. A local tombstone counts as a write at its deletion time,
 * so an older remote update can't resurrect a row deleted on this device.
 */
export function decide(local: { updatedAt: number } | undefined, tombstoneAt: number | undefined, remote: RemoteRow): Decision {
  const localStamp = Math.max(local?.updatedAt ?? -Infinity, tombstoneAt ?? -Infinity);
  const r = remoteStamp(remote);
  if (r <= localStamp) return 'skip';
  if (remote.deleted) return 'delete';
  return remote.data ? 'put' : 'skip';
}

export type FirstSyncChoice = 'upload' | 'replace' | 'merge';

export interface FirstSyncPlan {
  /** Rows to write locally (bypassing the outbox). */
  localPut: Partial<Record<SyncedTable, LocalRow[]>>;
  /** Local ids to delete (bypassing the outbox). */
  localDelete: Partial<Record<SyncedTable, string[]>>;
  /** Rows to push to the cloud. deleted=true pushes a tombstone. */
  push: Partial<Record<SyncedTable, { id: string; deleted: boolean; updatedAt: number; row?: LocalRow }[]>>;
}

/**
 * What to do the first time a device with local data signs in:
 *  - upload: the cloud becomes a copy of this device (cloud-only rows are tombstoned, local rows re-stamped).
 *  - replace: this device becomes a copy of the cloud.
 *  - merge: union of both; when a row exists on both sides, the newer updatedAt wins.
 */
export function planFirstSync(
  choice: FirstSyncChoice,
  local: Partial<Record<SyncedTable, LocalRow[]>>,
  remote: Partial<Record<SyncedTable, RemoteRow[]>>,
  now: number,
): FirstSyncPlan {
  const plan: FirstSyncPlan = { localPut: {}, localDelete: {}, push: {} };
  const tables = new Set([...Object.keys(local), ...Object.keys(remote)]) as Set<SyncedTable>;
  for (const table of tables) {
    const l = local[table] ?? [];
    const r = (remote[table] ?? []).filter((x) => !x.deleted && x.data);
    const lById = new Map(l.map((x) => [x.id, x]));
    const rById = new Map(r.map((x) => [x.id, x]));
    const put: LocalRow[] = [];
    const del: string[] = [];
    const push: { id: string; deleted: boolean; updatedAt: number; row?: LocalRow }[] = [];
    if (choice === 'upload') {
      for (const row of l) {
        const stamped = { ...row, updatedAt: Math.max(now, row.updatedAt + 1) };
        put.push(stamped);
        push.push({ id: row.id, deleted: false, updatedAt: stamped.updatedAt, row: stamped });
      }
      for (const row of r) if (!lById.has(row.id)) push.push({ id: row.id, deleted: true, updatedAt: Math.max(now, remoteStamp(row) + 1) });
    } else if (choice === 'replace') {
      for (const row of l) if (!rById.has(row.id)) del.push(row.id);
      for (const row of r) put.push(row.data as LocalRow);
    } else {
      for (const row of r) {
        const mine = lById.get(row.id);
        if (!mine || remoteStamp(row) > mine.updatedAt) put.push(row.data as LocalRow);
      }
      for (const row of l) {
        const theirs = rById.get(row.id);
        if (!theirs || row.updatedAt > remoteStamp(theirs)) push.push({ id: row.id, deleted: false, updatedAt: row.updatedAt, row });
      }
    }
    if (put.length) plan.localPut[table] = put;
    if (del.length) plan.localDelete[table] = del;
    if (push.length) plan.push[table] = push;
  }
  return plan;
}

/** Splits outbox work into batches of at most `size` rows per request, grouped by table. */
export function batchOutbox<T extends { table: SyncedTable }>(items: T[], size: number): { table: SyncedTable; items: T[] }[] {
  const byTable = new Map<SyncedTable, T[]>();
  for (const it of items) {
    const list = byTable.get(it.table) ?? [];
    list.push(it);
    byTable.set(it.table, list);
  }
  const out: { table: SyncedTable; items: T[] }[] = [];
  for (const [table, list] of byTable) for (let i = 0; i < list.length; i += size) out.push({ table, items: list.slice(i, i + size) });
  return out;
}

export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Postgres table names for each synced store. */
export const REMOTE_TABLE: Record<SyncedTable, string> = {
  boxes: 'boxes',
  bags: 'bags',
  entries: 'entries',
  pullLists: 'pull_lists',
  importBatches: 'import_batches',
  settings: 'settings',
  history: 'history',
};

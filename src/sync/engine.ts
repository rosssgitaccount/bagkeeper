import { db, getMeta, setMeta } from '../db/db';
import { SYNCED_TABLES, type OutboxItem, type SyncedTable } from '../db/types';
import { onLocalWrite, write } from '../db/write';
import { batchOutbox, decide, planFirstSync, remoteStamp, TOMBSTONE_TTL_MS, type FirstSyncChoice, type LocalRow, type RemoteRow } from './merge';

/** Everything the engine needs from the server; implemented with Supabase, mocked in tests. */
export interface RemoteAdapter {
  upsert(table: SyncedTable, rows: RemoteRow[]): Promise<void>;
  /** Rows with updated_at > since (or all when null), ordered by updated_at ascending. */
  pullSince(table: SyncedTable, since: string | null, limit: number): Promise<RemoteRow[]>;
  purgeTombstones(table: SyncedTable, beforeIso: string): Promise<void>;
  subscribe(onChange: () => void): () => void;
}

export type SyncPhase = 'disabled' | 'signedOut' | 'needsChoice' | 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncState {
  phase: SyncPhase;
  pending: number;
  lastSyncedAt?: number;
  error?: string;
  userId?: string;
  email?: string;
  /** needsChoice because this device holds a different account's collection (not just local data). */
  otherAccount?: boolean;
}

export const PUSH_BATCH = 200;
export const PULL_PAGE = 1000;
const CURSOR_OVERLAP_MS = 5000;
const PUSH_DEBOUNCE_MS = 2000;

const cursorKey = (userId: string, table: SyncedTable) => `syncCursor:${userId}:${table}`;
const firstSyncKey = (userId: string) => `firstSyncDone:${userId}`;
/** Which account the collection on this device belongs to (so another account never merges it). */
export const DEVICE_OWNER_KEY = 'deviceOwner';

/** The account this device's collection belongs to: the one recorded, else the one that synced here. */
async function deviceOwner(): Promise<string | null> {
  const owner = await getMeta<string | null>(DEVICE_OWNER_KEY, null);
  if (owner) return owner;
  const synced = await db.meta.where('key').startsWith('firstSyncDone:').toArray();
  const ids = synced.filter((m) => m.value).map((m) => m.key.slice('firstSyncDone:'.length));
  return ids.length === 1 ? ids[0] : ids.length > 1 ? '(several)' : null;
}

export class SyncEngine {
  private state: SyncState;
  private listeners = new Set<(s: SyncState) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private unsubRemote: (() => void) | null = null;
  private unsubLocal: (() => void) | null = null;
  private remote: RemoteAdapter | null = null;
  private userId: string | null = null;

  constructor(
    enabled: boolean,
    private readonly isOnline: () => boolean = () => (typeof navigator === 'undefined' ? true : navigator.onLine),
  ) {
    this.state = { phase: enabled ? 'signedOut' : 'disabled', pending: 0 };
  }

  getState(): SyncState {
    return this.state;
  }

  subscribe(fn: (s: SyncState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  private async refreshPending() {
    this.set({ pending: await db.outbox.count() });
  }

  /** Starts syncing for a signed-in user. Resolves to true if the first-sign-in choice is needed. */
  async start(remote: RemoteAdapter, userId: string, email?: string): Promise<boolean> {
    this.stop();
    this.remote = remote;
    this.userId = userId;
    this.set({ userId, email, error: undefined, lastSyncedAt: await getMeta<number | undefined>(`lastSyncedAt:${userId}`, undefined) });
    await this.refreshPending();
    // Another person signs in on a device that holds someone else's collection: never merge or upload
    // it into this account; offer to switch the device to this account's collection instead.
    const owner = await deviceOwner();
    if (owner && owner !== userId && (await hasMeaningfulLocalData())) {
      this.set({ phase: 'needsChoice', otherAccount: true });
      return true;
    }
    const done = await getMeta<boolean>(firstSyncKey(userId), false);
    if (!done) {
      if (await hasMeaningfulLocalData()) {
        this.set({ phase: 'needsChoice' });
        return true;
      }
      await this.resolveFirstSync('auto');
      return false;
    }
    await setMeta(DEVICE_OWNER_KEY, userId);
    this.attach();
    this.schedule(0);
    return false;
  }

  private attach() {
    if (!this.remote) return;
    this.unsubRemote = this.remote.subscribe(() => this.schedule(300));
    this.unsubLocal = onLocalWrite(() => {
      void this.refreshPending();
      this.schedule(PUSH_DEBOUNCE_MS);
    });
    this.set({ phase: this.isOnline() ? 'idle' : 'offline' });
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsubRemote?.();
    this.unsubLocal?.();
    this.unsubRemote = null;
    this.unsubLocal = null;
  }

  signOut() {
    this.stop();
    this.remote = null;
    this.userId = null;
    this.set({ phase: this.state.phase === 'disabled' ? 'disabled' : 'signedOut', userId: undefined, email: undefined, error: undefined, otherAccount: undefined });
  }

  /** Debounced sync. */
  schedule(delayMs = PUSH_DEBOUNCE_MS) {
    if (!this.remote || this.state.phase === 'needsChoice') return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, delayMs);
  }

  /** Push the outbox, then pull changes since the last cursor. */
  async syncNow(): Promise<void> {
    if (!this.remote || !this.userId || this.state.phase === 'needsChoice') return;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (!this.isOnline()) {
      await this.refreshPending();
      this.set({ phase: 'offline' });
      return;
    }
    this.running = (async () => {
      this.set({ phase: 'syncing', error: undefined });
      try {
        do {
          this.again = false;
          await this.push();
          await this.pull();
        } while (this.again);
        await this.cleanup();
        const now = Date.now();
        await setMeta(`lastSyncedAt:${this.userId}`, now);
        await this.refreshPending();
        this.set({ phase: 'idle', lastSyncedAt: now });
      } catch (err) {
        await this.refreshPending();
        this.set({ phase: this.isOnline() ? 'error' : 'offline', error: (err as Error)?.message ?? String(err) });
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Sends queued local changes as whole-row upserts (tombstones for deletes). */
  async push(): Promise<number> {
    const remote = this.remote!;
    const userId = this.userId!;
    let sent = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const items = await db.outbox.orderBy('updatedAt').limit(PUSH_BATCH * 5).toArray();
      if (!items.length) break;
      for (const batch of batchOutbox(items, PUSH_BATCH)) {
        const rows = await this.rowsFor(batch.table, batch.items, userId);
        if (rows.length) await remote.upsert(batch.table, rows);
        // Only clear items that weren't rewritten while we were pushing.
        await db.transaction('rw', db.outbox, async () => {
          for (const it of batch.items) {
            const cur = await db.outbox.get(it.key);
            if (cur && cur.updatedAt === it.updatedAt && cur.deleted === it.deleted) await db.outbox.delete(it.key);
          }
        });
        sent += batch.items.length;
      }
      await this.refreshPending();
    }
    return sent;
  }

  private async rowsFor(table: SyncedTable, items: OutboxItem[], userId: string): Promise<RemoteRow[]> {
    const locals = (await db.syncedTable(table).bulkGet(items.map((i) => i.rowId))) as (LocalRow | undefined)[];
    const rows: RemoteRow[] = [];
    items.forEach((it, i) => {
      const local = locals[i];
      if (it.deleted || !local) {
        rows.push({ id: it.rowId, user_id: userId, data: { id: it.rowId, updatedAt: it.updatedAt }, updated_at: new Date(it.updatedAt).toISOString(), deleted: true });
      } else {
        rows.push({ id: local.id, user_id: userId, data: local, updated_at: new Date(local.updatedAt).toISOString(), deleted: false });
      }
    });
    return rows;
  }

  /** Pulls rows changed since the last cursor for every table and applies them with last-write-wins. */
  async pull(): Promise<number> {
    const remote = this.remote!;
    const userId = this.userId!;
    let applied = 0;
    for (const table of SYNCED_TABLES) {
      const stored = await getMeta<string | null>(cursorKey(userId, table), null);
      let since = stored ? new Date(Date.parse(stored) - CURSOR_OVERLAP_MS).toISOString() : null;
      let maxSeen = stored;
      for (let guard = 0; guard < 10000; guard++) {
        const rows = await remote.pullSince(table, since, PULL_PAGE);
        if (!rows.length) break;
        applied += await applyRemoteRows(table, rows);
        const last = rows[rows.length - 1].updated_at;
        if (!maxSeen || Date.parse(last) > Date.parse(maxSeen)) maxSeen = last;
        if (rows.length < PULL_PAGE) break;
        since = last;
      }
      if (maxSeen && maxSeen !== stored) await setMeta(cursorKey(userId, table), maxSeen);
    }
    return applied;
  }

  /** Removes tombstones older than 30 days locally and (once a day) on the server. */
  private async cleanup() {
    const cutoff = Date.now() - TOMBSTONE_TTL_MS;
    await db.tombstones.where('deletedAt').below(cutoff).delete();
    const last = await getMeta<number>('tombstonePurgeAt', 0);
    if (Date.now() - last > 24 * 60 * 60 * 1000 && this.remote) {
      for (const table of SYNCED_TABLES) await this.remote.purgeTombstones(table, new Date(cutoff).toISOString());
      await setMeta('tombstonePurgeAt', Date.now());
    }
  }

  /** Executes the user's first-sign-in choice. */
  async resolveFirstSync(requested: FirstSyncChoice | 'auto'): Promise<void> {
    const remote = this.remote;
    const userId = this.userId;
    if (!remote || !userId) return;
    this.set({ phase: 'syncing', error: undefined });
    try {
      const remoteRows: Partial<Record<SyncedTable, RemoteRow[]>> = {};
      for (const table of SYNCED_TABLES) {
        const all: RemoteRow[] = [];
        let since: string | null = null;
        for (let guard = 0; guard < 10000; guard++) {
          const page = await remote.pullSince(table, since, PULL_PAGE);
          all.push(...page);
          if (page.length < PULL_PAGE) break;
          since = page[page.length - 1].updated_at;
        }
        remoteRows[table] = all;
      }
      const localRows: Partial<Record<SyncedTable, LocalRow[]>> = {};
      for (const table of SYNCED_TABLES) localRows[table] = (await db.syncedTable(table).toArray()) as LocalRow[];
      // Untouched device: take the cloud if it has boxes, otherwise upload the starter box.
      const choice: FirstSyncChoice = requested === 'auto' ? ((remoteRows.boxes ?? []).some((r) => !r.deleted) ? 'replace' : 'merge') : requested;
      // Someone else's collection is on this device: only "switch to mine" (replace) is allowed.
      if (this.state.otherAccount && choice !== 'replace') throw new Error("This device has another account's collection; it can only be switched to yours.");
      const plan = planFirstSync(choice, localRows, remoteRows, Date.now());
      await executeFirstSyncPlan(plan, remoteRows, choice);
      if (choice === 'merge') await fixBoxNumberClashes();
      for (const table of SYNCED_TABLES) {
        const rows = remoteRows[table] ?? [];
        const max = rows.reduce<string | null>((m, r) => (!m || Date.parse(r.updated_at) > Date.parse(m) ? r.updated_at : m), null);
        if (max) await setMeta(cursorKey(userId, table), max);
      }
      await setMeta(firstSyncKey(userId), true);
      await setMeta(DEVICE_OWNER_KEY, userId);
      this.set({ phase: 'idle', otherAccount: undefined });
      this.attach();
      await this.syncNow();
    } catch (err) {
      this.set({ phase: 'error', error: (err as Error)?.message ?? String(err) });
      throw err;
    }
  }
}

/** Applies pulled rows locally (bypassing the outbox) with last-write-wins. Returns how many changed. */
export async function applyRemoteRows(table: SyncedTable, rows: RemoteRow[]): Promise<number> {
  let changed = 0;
  const t = db.syncedTable(table);
  await db.transaction('rw', [t, db.outbox, db.tombstones], async () => {
    const ids = rows.map((r) => r.id);
    const locals = (await t.bulkGet(ids)) as (LocalRow | undefined)[];
    const tombs = await db.tombstones.bulkGet(ids.map((id) => `${table}:${id}`));
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const d = decide(locals[i], tombs[i]?.deletedAt, r);
      if (d === 'skip') continue;
      const key = `${table}:${r.id}`;
      const pending = await db.outbox.get(key);
      if (pending && pending.updatedAt < remoteStamp(r)) await db.outbox.delete(key);
      if (d === 'delete') {
        if (locals[i]) await t.delete(r.id);
        await db.tombstones.put({ key, table, rowId: r.id, deletedAt: remoteStamp(r) });
      } else {
        await t.put(r.data as LocalRow);
        if (tombs[i]) await db.tombstones.delete(key);
      }
      changed++;
    }
  });
  return changed;
}

async function executeFirstSyncPlan(plan: ReturnType<typeof planFirstSync>, _remote: Partial<Record<SyncedTable, RemoteRow[]>>, choice: FirstSyncChoice) {
  await db.transaction('rw', [...SYNCED_TABLES, 'outbox', 'tombstones'], async () => {
    if (choice === 'replace') {
      await db.outbox.clear();
      await db.tombstones.clear();
    }
    for (const table of SYNCED_TABLES) {
      const t = db.syncedTable(table);
      const del = plan.localDelete[table] ?? [];
      if (del.length) await t.bulkDelete(del);
      const put = plan.localPut[table] ?? [];
      if (put.length) await t.bulkPut(put);
      const push = plan.push[table] ?? [];
      if (push.length) {
        await db.outbox.bulkPut(push.map((p) => ({ key: `${table}:${p.id}`, table, rowId: p.id, updatedAt: p.updatedAt, deleted: p.deleted })));
      }
    }
  });
}

/** After a merge two devices may both have "Box 1": renumber the newer one. */
export async function fixBoxNumberClashes(): Promise<void> {
  const boxes = (await db.boxes.toArray()).sort((a, b) => a.createdAt - b.createdAt);
  const used = new Set<number>();
  const changes: typeof boxes = [];
  for (const box of boxes) {
    if (!used.has(box.number)) {
      used.add(box.number);
      continue;
    }
    let n = 1;
    while (used.has(n)) n++;
    used.add(n);
    changes.push({ ...box, number: n, name: box.name === `Box ${box.number}` ? `Box ${n}` : box.name });
  }
  if (!changes.length) return;
  await write(async (w) => {
    await w.bulkPut('boxes', changes);
  });
}

/** True when this device holds more than the untouched first-run state. */
export async function hasMeaningfulLocalData(): Promise<boolean> {
  const [entries, bags, boxes, pulls, imports] = await Promise.all([db.entries.count(), db.bags.count(), db.boxes.count(), db.pullLists.count(), db.importBatches.count()]);
  return entries > 0 || bags > 0 || boxes > 1 || pulls > 0 || imports > 0;
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { write } from '../db/write';
import { clearLocalDatabase } from '../db/backup';
import { addToLocation, createBag, createBox } from '../db/repo';
import { SYNCED_TABLES, type SyncedTable } from '../db/types';
import { applyRemoteRows, PUSH_BATCH, SyncEngine, type RemoteAdapter } from './engine';
import { batchOutbox, decide, planFirstSync, type LocalRow, type RemoteRow } from './merge';

/** In-memory Supabase stand-in that applies the same LWW guard as the SQL trigger. */
class FakeServer implements RemoteAdapter {
  tables = new Map<SyncedTable, Map<string, RemoteRow>>(SYNCED_TABLES.map((t) => [t, new Map()]));
  clock = Date.parse('2026-01-01T00:00:00Z');
  upsertCalls: { table: SyncedTable; size: number }[] = [];
  listeners = new Set<() => void>();

  private tick() {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  async upsert(table: SyncedTable, rows: RemoteRow[]) {
    this.upsertCalls.push({ table, size: rows.length });
    const t = this.tables.get(table)!;
    for (const r of rows) {
      const old = t.get(r.id);
      if (old && (old.data?.updatedAt ?? 0) > (r.data?.updatedAt ?? 0)) continue;
      t.set(r.id, { ...r, updated_at: this.tick() });
    }
    for (const l of this.listeners) l();
  }

  async pullSince(table: SyncedTable, since: string | null, limit: number) {
    return [...this.tables.get(table)!.values()]
      .filter((r) => !since || Date.parse(r.updated_at) > Date.parse(since))
      .sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))
      .slice(0, limit);
  }

  async purgeTombstones() {}

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Simulates a write from another device. */
  external(table: SyncedTable, row: LocalRow | { id: string; updatedAt: number }, deleted = false) {
    this.tables.get(table)!.set(row.id, { id: row.id, data: row as LocalRow, deleted, updated_at: this.tick() });
  }
}

beforeEach(async () => {
  await clearLocalDatabase();
});

describe('outbox', () => {
  it('records every local write once per row and batches pushes', async () => {
    const box = await createBox({ type: 'monster3200' });
    await write(async (w) => {
      await w.put('boxes', { ...box, name: 'Renamed' });
      await w.put('boxes', { ...box, name: 'Renamed again' });
    });
    const items = await db.outbox.toArray();
    expect(items.filter((i) => i.rowId === box.id)).toHaveLength(1);

    const fake = Array.from({ length: 450 }, (_, i) => ({ table: (i % 3 ? 'entries' : 'bags') as SyncedTable, i }));
    const batches = batchOutbox(fake, PUSH_BATCH);
    expect(batches.every((b) => b.items.length <= PUSH_BATCH)).toBe(true);
    expect(batches.reduce((s, b) => s + b.items.length, 0)).toBe(450);
    expect(batches.map((b) => [b.table, b.items.length])).toEqual([
      ['bags', 150],
      ['entries', 200],
      ['entries', 100],
    ]);
  });

  it('pushes the outbox in batches of at most 200 rows and empties it', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write(async (w) => {
      for (let i = 0; i < 450; i++) await addToLocation(w, { scryfallId: `card-${i}`, finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id);
    });
    const server = new FakeServer();
    const engine = new SyncEngine(true, () => true);
    await engine.start(server, 'user-1');
    await engine.resolveFirstSync('upload');
    expect(await db.outbox.count()).toBe(0);
    const entryCalls = server.upsertCalls.filter((c) => c.table === 'entries');
    expect(entryCalls.every((c) => c.size <= PUSH_BATCH)).toBe(true);
    expect(entryCalls.reduce((s, c) => s + c.size, 0)).toBe(450);
    expect(server.tables.get('entries')!.size).toBe(450);
    engine.stop();
  });
});

describe('last-write-wins', () => {
  const remote = (updatedAt: number, deleted = false): RemoteRow => ({ id: 'x', data: { id: 'x', updatedAt }, updated_at: new Date().toISOString(), deleted });

  it('applies newer remote rows and skips older or equal ones', () => {
    expect(decide({ updatedAt: 100 }, undefined, remote(200))).toBe('put');
    expect(decide({ updatedAt: 300 }, undefined, remote(200))).toBe('skip');
    expect(decide({ updatedAt: 200 }, undefined, remote(200))).toBe('skip');
    expect(decide(undefined, undefined, remote(1))).toBe('put');
  });

  it('a local tombstone beats an older remote update', () => {
    expect(decide(undefined, 500, remote(400))).toBe('skip');
    expect(decide(undefined, 500, remote(600))).toBe('put');
  });

  it('remote tombstones delete older local rows only', () => {
    expect(decide({ updatedAt: 100 }, undefined, remote(200, true))).toBe('delete');
    expect(decide({ updatedAt: 300 }, undefined, remote(200, true))).toBe('skip');
  });

  it('keeps whole-row upserts: a newer remote entry replaces quantity and location together', async () => {
    const now = Date.now();
    await db.entries.put({ id: 'e1', scryfallId: 's', locationType: 'bag', locationId: 'a', quantity: 3, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: now, updatedAt: now });
    await applyRemoteRows('entries', [
      { id: 'e1', deleted: false, updated_at: new Date().toISOString(), data: { id: 'e1', scryfallId: 's', locationType: 'bag', locationId: 'b', quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: now, updatedAt: now + 10 } },
    ]);
    expect(await db.entries.get('e1')).toMatchObject({ locationId: 'b', quantity: 1 });
    // older update ignored
    await applyRemoteRows('entries', [
      { id: 'e1', deleted: false, updated_at: new Date().toISOString(), data: { id: 'e1', scryfallId: 's', locationType: 'bag', locationId: 'c', quantity: 9, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: now, updatedAt: now + 5 } },
    ]);
    expect(await db.entries.get('e1')).toMatchObject({ locationId: 'b', quantity: 1 });
  });

  it('the server keeps the newer row when an offline device pushes an older one', async () => {
    const server = new FakeServer();
    server.external('boxes', { id: 'b1', updatedAt: 200, name: 'new' } as LocalRow);
    await server.upsert('boxes', [{ id: 'b1', data: { id: 'b1', updatedAt: 100, name: 'old' }, deleted: false, updated_at: '' }]);
    expect(server.tables.get('boxes')!.get('b1')!.data!.name).toBe('new');
  });
});

describe('tombstones', () => {
  it('local deletes push a tombstone and remote tombstones delete locally without resurrection', async () => {
    const server = new FakeServer();
    const engine = new SyncEngine(true, () => true);
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await engine.start(server, 'user-1');
    await engine.resolveFirstSync('upload');
    expect(server.tables.get('bags')!.get(bag.id)!.deleted).toBe(false);

    // delete locally → tombstone on the server
    await write((w) => w.remove('bags', bag.id));
    await engine.syncNow();
    expect(server.tables.get('bags')!.get(bag.id)).toMatchObject({ deleted: true });

    // another device deletes the box → it disappears here
    server.external('boxes', { id: box.id, updatedAt: Date.now() + 1000 }, true);
    await engine.syncNow();
    expect(await db.boxes.get(box.id)).toBeUndefined();
    expect(await db.tombstones.get(`boxes:${box.id}`)).toBeDefined();

    // a stale update from a third device can't bring it back
    server.external('boxes', { ...box, updatedAt: box.updatedAt } as unknown as LocalRow);
    await engine.syncNow();
    expect(await db.boxes.get(box.id)).toBeUndefined();
    engine.stop();
  });

  it('pulls changes made on another device', async () => {
    const server = new FakeServer();
    const engine = new SyncEngine(true, () => true);
    await engine.start(server, 'user-2');
    const now = Date.now();
    server.external('boxes', { id: 'remote-box', number: 7, name: 'Box 7', type: 'custom', rows: 2, createdAt: now, updatedAt: now } as unknown as LocalRow);
    await engine.syncNow();
    expect(await db.boxes.get('remote-box')).toMatchObject({ name: 'Box 7' });
    expect(engine.getState().phase).toBe('idle');
    engine.stop();
  });

  it('reports offline with pending changes', async () => {
    let online = false;
    const engine = new SyncEngine(true, () => online);
    const server = new FakeServer();
    await engine.start(server, 'user-3');
    await createBox({ type: 'monster3200' });
    await engine.syncNow();
    expect(engine.getState()).toMatchObject({ phase: 'offline' });
    expect(engine.getState().pending).toBeGreaterThan(0);
    online = true;
    await engine.syncNow();
    expect(engine.getState()).toMatchObject({ phase: 'idle', pending: 0 });
    engine.stop();
  });
});

describe('first sign-in choices', () => {
  const L = (id: string, updatedAt: number, extra: Record<string, unknown> = {}): LocalRow => ({ id, updatedAt, ...extra });
  const R = (id: string, updatedAt: number, extra: Record<string, unknown> = {}): RemoteRow => ({ id, updatedAt: undefined, data: { id, updatedAt, ...extra }, updated_at: new Date(updatedAt).toISOString(), deleted: false }) as RemoteRow;

  const local = { boxes: [L('a', 10), L('shared', 50, { v: 'local' })] };
  const remote = { boxes: [R('b', 20), R('shared', 40, { v: 'remote' })] };

  it('upload: cloud becomes this device (re-stamped), cloud-only rows are tombstoned', () => {
    const plan = planFirstSync('upload', local, remote, 1000);
    expect(plan.push.boxes!.map((p) => [p.id, p.deleted])).toEqual([
      ['a', false],
      ['shared', false],
      ['b', true],
    ]);
    expect(plan.push.boxes!.every((p) => p.updatedAt >= 1000)).toBe(true);
    expect(plan.localDelete.boxes).toBeUndefined();
  });

  it('replace: this device becomes the cloud', () => {
    const plan = planFirstSync('replace', local, remote, 1000);
    expect(plan.localDelete.boxes).toEqual(['a']);
    expect(plan.localPut.boxes!.map((r) => [r.id, r.v])).toEqual([
      ['b', undefined],
      ['shared', 'remote'],
    ]);
    expect(plan.push.boxes).toBeUndefined();
  });

  it('merge: union, newer row wins', () => {
    const plan = planFirstSync('merge', local, remote, 1000);
    expect(plan.localPut.boxes!.map((r) => r.id)).toEqual(['b']);
    expect(plan.push.boxes!.map((p) => p.id)).toEqual(['a', 'shared']);
  });

  it('asks for a choice when the device already has data, and merges on request', async () => {
    const box = await createBox({ type: 'monster3200' });
    await createBag({ boxId: box.id, row: 1 });
    const server = new FakeServer();
    const now = Date.now();
    server.external('boxes', { id: 'cloud-box', number: 1, name: 'Box 1', type: 'monster3200', rows: 4, createdAt: now + 5, updatedAt: now + 5 } as unknown as LocalRow);
    const engine = new SyncEngine(true, () => true);
    const states: string[] = [];
    engine.subscribe((s) => states.push(s.phase));
    const needs = await engine.start(server, 'user-4');
    expect(needs).toBe(true);
    expect(engine.getState().phase).toBe('needsChoice');
    await engine.resolveFirstSync('merge');
    const boxes = await db.boxes.toArray();
    expect(boxes.map((b) => b.number).sort()).toEqual([1, 2]);
    expect(server.tables.get('boxes')!.size).toBe(2);
    expect(engine.getState().phase).toBe('idle');
    engine.stop();
  });

  it('an untouched device takes the cloud data automatically', async () => {
    await createBox({ type: 'monster3200' }); // onboarding box only
    const server = new FakeServer();
    const now = Date.now();
    server.external('boxes', { id: 'cloud-box', number: 1, name: 'Box 1', type: 'monster3200', rows: 4, createdAt: now, updatedAt: now } as unknown as LocalRow);
    const engine = new SyncEngine(true, () => true);
    const spy = vi.fn();
    engine.subscribe(spy);
    expect(await engine.start(server, 'user-5')).toBe(false);
    expect((await db.boxes.toArray()).map((b) => b.id)).toEqual(['cloud-box']);
    engine.stop();
  });
});

describe('several accounts', () => {
  it('stores each account\'s settings under its own id in the cloud (the local id is the same everywhere)', async () => {
    const { remoteRowId, localRows } = await import('./supabase');
    const { SETTINGS_ID } = await import('../db/types');
    expect(remoteRowId('settings', SETTINGS_ID, 'user-a')).toBe('user-a');
    expect(remoteRowId('settings', SETTINGS_ID, 'user-b')).toBe('user-b');
    expect(remoteRowId('entries', 'e1', 'user-a')).toBe('e1');
    const pulled = localRows('settings', [{ id: 'user-a', data: { id: SETTINGS_ID, updatedAt: 5 }, updated_at: '', deleted: false }], 'user-a');
    expect(pulled[0].id).toBe(SETTINGS_ID);
    // The old shared row still counts for the account that owns it, as long as it isn't deleted.
    expect(localRows('settings', [{ id: SETTINGS_ID, data: { id: SETTINGS_ID, updatedAt: 1 }, updated_at: '', deleted: true }], 'user-a')).toHaveLength(0);
  });

  it('never merges one account\'s collection into another account that signs in on the same device', async () => {
    const box = await createBox({ type: 'monster3200' });
    const bag = await createBag({ boxId: box.id, row: 1 });
    await write((w) => addToLocation(w, { scryfallId: 'mine', finish: 'nonfoil', condition: 'NM', language: 'en' }, 1, 'bag', bag.id));
    const serverA = new FakeServer();
    const a = new SyncEngine(true, () => true);
    await a.start(serverA, 'user-a');
    await a.resolveFirstSync('upload');
    a.signOut();

    // Someone else signs in here.
    const serverB = new FakeServer();
    const b = new SyncEngine(true, () => true);
    expect(await b.start(serverB, 'user-b')).toBe(true);
    expect(b.getState()).toMatchObject({ phase: 'needsChoice', otherAccount: true });
    await expect(b.resolveFirstSync('merge')).rejects.toThrow(/another account/);
    expect([...serverB.tables.get('entries')!.values()]).toHaveLength(0);
    // Switching gives them their own (empty) collection; A's cards are still in A's cloud.
    await b.resolveFirstSync('replace');
    expect(await db.entries.count()).toBe(0);
    expect([...serverA.tables.get('entries')!.values()]).toHaveLength(1);
    expect(b.getState().otherAccount).toBeUndefined();
    b.stop();

    // The device is now B's: B signing in again goes straight to syncing.
    const again = new SyncEngine(true, () => true);
    expect(await again.start(serverB, 'user-b')).toBe(false);
    again.stop();
  });
});

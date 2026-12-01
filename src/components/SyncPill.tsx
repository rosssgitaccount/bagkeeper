import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { syncEngine } from '../sync';
import type { SyncState } from '../sync/engine';
import { timeAgo } from '../lib/format';
import { Spinner } from './FillBar';

export function useSyncState(): SyncState {
  const [state, setState] = useState<SyncState>(syncEngine.getState());
  useEffect(() => syncEngine.subscribe(setState), []);
  return state;
}

/**
 * Synced / Syncing… / Offline, changes pending / Error, tap to retry. Hidden when sync isn't configured.
 * Signed out: hidden on a device that never synced; on one that did, a warning that changes here
 * aren't reaching your other devices.
 */
export function SyncPill() {
  const s = useSyncState();
  const syncedBefore = useLiveQuery(() => db.meta.where('key').startsWith('firstSyncDone:').count(), [], 0);
  const waiting = useLiveQuery(() => db.outbox.count(), [], 0);
  if (s.phase === 'disabled') return null;
  if (s.phase === 'signedOut') {
    if (!syncedBefore) return null;
    return (
      <Link
        to="/settings#sync"
        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-danger/50 px-3 text-xs font-medium text-danger"
        title="This device is signed out, so its changes aren't syncing to your other devices. Tap to sign in."
      >
        <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
        Not syncing{waiting ? ` · ${waiting} waiting` : ''} · sign in
      </Link>
    );
  }
  let text = 'Synced';
  let tone = 'text-ok border-ok/40';
  if (s.phase === 'syncing') {
    text = 'Syncing…';
    tone = 'text-muted border-line';
  } else if (s.phase === 'offline') {
    text = s.pending ? `Offline, ${s.pending} pending` : 'Offline';
    tone = 'text-warn border-warn/50';
  } else if (s.phase === 'error') {
    text = 'Sync error · retry';
    tone = 'text-danger border-danger/50';
  } else if (s.phase === 'needsChoice') {
    text = 'Sync: choose';
    tone = 'text-warn border-warn/50';
  } else if (s.pending) {
    text = `${s.pending} pending`;
    tone = 'text-muted border-line';
  }
  return (
    <button
      className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${tone}`}
      onClick={() => void syncEngine.syncNow()}
      title={s.error ? s.error : `Last synced ${timeAgo(s.lastSyncedAt)}. Tap to sync now.`}
      aria-label={`Sync status: ${text}. Tap to sync now.`}
    >
      {s.phase === 'syncing' ? <Spinner className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
      {text}
    </button>
  );
}

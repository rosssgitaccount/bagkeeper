import { useEffect, useState } from 'react';
import { syncEngine } from '../sync';
import type { SyncState } from '../sync/engine';
import { timeAgo } from '../lib/format';
import { Spinner } from './FillBar';

export function useSyncState(): SyncState {
  const [state, setState] = useState<SyncState>(syncEngine.getState());
  useEffect(() => syncEngine.subscribe(setState), []);
  return state;
}

/** Synced / Syncing… / Offline, changes pending / Error, tap to retry. Hidden when sync isn't configured or signed out. */
export function SyncPill() {
  const s = useSyncState();
  if (s.phase === 'disabled' || s.phase === 'signedOut') return null;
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

import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { useSyncState } from '../../components/SyncPill';
import { syncEngine } from '../../sync';
import type { FirstSyncChoice } from '../../sync/merge';
import { signOut } from '../../sync';

/** First sign-in on a device that already has data: Upload / Replace / Merge. */
export function FirstSyncDialog() {
  const s = useSyncState();
  const [busy, setBusy] = useState<FirstSyncChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const choose = async (c: FirstSyncChoice) => {
    setBusy(c);
    setError(null);
    try {
      await syncEngine.resolveFirstSync(c);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  if (s.otherAccount) {
    return (
      <Dialog open={s.phase === 'needsChoice' || busy !== null} onClose={() => undefined} title="This device has someone else's collection">
        <p className="mb-3 text-sm text-muted">
          You signed in as {s.email ?? 'your account'}, but the cards on this device belong to another account that used it before. They won't be added to your account.
        </p>
        <div className="flex flex-col gap-2">
          <button className="btn btn-primary justify-start text-left" disabled={!!busy} onClick={() => choose('replace')}>
            <span>
              <strong>Switch this device to my collection</strong>
              <span className="block text-xs opacity-80">
                The other account's cards leave this device (they stay in that account's cloud).
                {s.pending ? ` ${s.pending} of its changes haven't been uploaded yet and would be lost; to keep them, sign out and let that person sign in here first.` : ''}
              </span>
            </span>
          </button>
          <button className="btn justify-start text-left" disabled={!!busy} onClick={() => void signOut()}>
            <span>
              <strong>Sign out</strong>
              <span className="block text-xs text-muted">Leave this device as it is.</span>
            </span>
          </button>
        </div>
        {busy && <p className="mt-3 text-sm text-muted">Working…</p>}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      </Dialog>
    );
  }
  return (
    <Dialog open={s.phase === 'needsChoice' || busy !== null} onClose={() => undefined} title="This device already has data">
      <p className="mb-4 text-sm text-muted">You signed in as {s.email ?? 'your account'}. How should this device's collection combine with your cloud data?</p>
      <div className="flex flex-col gap-2">
        <button className="btn justify-start text-left" disabled={!!busy} onClick={() => choose('upload')}>
          <span>
            <strong>Upload this device's data</strong>
            <span className="block text-xs text-muted">The cloud becomes a copy of this device.</span>
          </span>
        </button>
        <button className="btn justify-start text-left" disabled={!!busy} onClick={() => choose('replace')}>
          <span>
            <strong>Replace with cloud data</strong>
            <span className="block text-xs text-muted">This device becomes a copy of the cloud. Local-only changes are lost.</span>
          </span>
        </button>
        <button className="btn btn-primary justify-start text-left" disabled={!!busy} onClick={() => choose('merge')}>
          <span>
            <strong>Merge</strong>
            <span className="block text-xs opacity-80">Keep both. Where the same item changed on both, the newest change wins.</span>
          </span>
        </button>
      </div>
      {busy && <p className="mt-3 text-sm text-muted">Working…</p>}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
    </Dialog>
  );
}

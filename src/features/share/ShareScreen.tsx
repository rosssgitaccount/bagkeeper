import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import shareSql from '../../../supabase/migrations/002_shares.sql?raw';
import { useCollection } from '../../db/hooks';
import { binderItems, fillBinderPockets } from '../../db/repo';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { useSyncState } from '../../components/SyncPill';
import { copyText } from '../../lib/clipboard';
import { bindersOf } from '../../storage/binders';
import { deleteShare, listShares, saveShare, ShareSetupNeeded, supabaseSqlEditorUrl, type ShareRow } from '../../share/api';
import { binderSnapshot, collectionSnapshot, shareUrl, type ShareData } from '../../share/snapshot';
import { plural } from '../../lib/format';

function SetupSteps({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  return (
    <div className="card mb-4 flex flex-col gap-3 p-4 text-sm">
      <h2 className="font-semibold">One-time setup for share links</h2>
      <p className="text-muted">
        Your cloud data is private to your account, so share links need a separate place for read-only copies. That takes one change to your Supabase database, which only you can make. It adds a <code>shares</code> table that nobody can list or browse: a share can only be opened with its exact link.
      </p>
      <ol className="flex list-decimal flex-col gap-2 pl-5">
        <li>
          <button
            className="btn btn-sm"
            onClick={async () => {
              const ok = await copyText(shareSql);
              toast.show({ message: ok ? 'SQL copied' : "Couldn't copy", tone: ok ? 'success' : 'error' });
            }}
          >
            <Icon name="copy" size={16} /> Copy the SQL
          </button>
        </li>
        <li>
          <a className="btn btn-sm" href={supabaseSqlEditorUrl()} target="_blank" rel="noreferrer">
            Open your Supabase SQL editor
          </a>{' '}
          (sign in to Supabase if asked).
        </li>
        <li>Paste it into a new query and press Run. It should say “Success. No rows returned”.</li>
        <li>
          <button className="btn btn-sm btn-primary" onClick={onDone}>
            I ran it, check again
          </button>
        </li>
      </ol>
      <details>
        <summary className="cursor-pointer text-xs text-muted">Show the SQL</summary>
        <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-raised p-2 text-[11px] leading-snug">{shareSql}</pre>
      </details>
    </div>
  );
}

export default function ShareScreen() {
  const { index, settings } = useCollection();
  const sync = useSyncState();
  const toast = useToast();
  const [params] = useSearchParams();
  const binders = useMemo(() => bindersOf(settings), [settings]);
  const [shares, setShares] = useState<ShareRow[] | null>(null);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState(params.get('binder') ?? 'collection');
  const sourceBinder = binders.find((b) => b.id === source);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [prices, setPrices] = useState(true);
  const [includeDecks, setIncludeDecks] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ShareRow | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setShares(await listShares());
      setSetupNeeded(false);
    } catch (e) {
      if (e instanceof ShareSetupNeeded) setSetupNeeded(true);
      else setError((e as Error).message);
      setShares([]);
    }
  }, []);
  useEffect(() => {
    if (sync.phase !== 'disabled' && sync.phase !== 'signedOut') void load();
  }, [load, sync.phase]);

  const build = async (src: string, opts: { title: string; note?: string; prices: boolean; includeDecks?: boolean }): Promise<ShareData> => {
    if (src === 'collection') return collectionSnapshot(index.items, { title: opts.title, note: opts.note, prices: opts.prices, includeDecks: Boolean(opts.includeDecks) });
    const binder = binders.find((b) => b.id === src);
    if (!binder) throw new Error('That binder no longer exists.');
    await fillBinderPockets(binder.id);
    return binderSnapshot(binder, await binderItems(binder.id), { title: opts.title, note: opts.note, prices: opts.prices });
  };

  const create = async () => {
    setBusy('create');
    try {
      const name = title.trim() || (sourceBinder ? sourceBinder.name : 'My collection');
      const data = await build(source, { title: name, note: note.trim(), prices, includeDecks });
      const row = await saveShare(data);
      setMade(shareUrl(row.token));
      setTitle('');
      setNote('');
      await load();
    } catch (e) {
      if (e instanceof ShareSetupNeeded) setSetupNeeded(true);
      else toast.show({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const refresh = async (s: ShareRow) => {
    setBusy(s.id);
    try {
      const src = s.source ?? (s.kind === 'collection' ? 'collection' : '');
      const data = await build(src, { title: s.title, note: s.note, prices: s.opts?.prices ?? true, includeDecks: s.opts?.includeDecks });
      await saveShare(data, s.id);
      toast.show({ message: `Updated “${s.title}”. The link stays the same.`, tone: 'success' });
      await load();
    } catch (e) {
      toast.show({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async (url: string) => {
    if (navigator.share) {
      try {
        await navigator.share({ url, title: 'Bagkeeper' });
        return;
      } catch {
        /* cancelled or unsupported: copy instead */
      }
    }
    const ok = await copyText(url);
    toast.show({ message: ok ? 'Link copied' : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  if (sync.phase === 'disabled' || sync.phase === 'signedOut') {
    return (
      <div>
        <PageHeader title="Share" />
        <div className="card p-4 text-sm">
          <p>Share links live in your cloud account, so sign in first.</p>
          <Link className="btn btn-sm btn-primary mt-3" to="/settings">
            Settings → Cloud sync
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Share" />
      <p className="mb-3 text-sm text-muted">Make a link a friend can open to see a binder or your collection, without signing in. They see a read-only copy; nothing about your bags, boxes or account.</p>

      {setupNeeded && <SetupSteps onDone={load} />}
      {error && <p className="card mb-3 p-3 text-sm text-danger">{error}</p>}

      {!setupNeeded && (
        <div className="card mb-4 flex flex-col gap-3 p-4">
          <h2 className="font-semibold">New share link</h2>
          <label className="flex flex-col gap-1 text-sm font-medium">
            What to share
            <select className="select" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="collection">My whole collection</option>
              {binders.map((b) => (
                <option key={b.id} value={b.id}>
                  Binder: {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Title
            <input className="input" placeholder={sourceBinder ? sourceBinder.name : 'My collection'} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Note (optional)
            <textarea className="input min-h-[60px] py-2" placeholder="e.g. Trades welcome, message me" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="flex min-h-[40px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={prices} onChange={(e) => setPrices(e.target.checked)} />
            Show prices
          </label>
          {source === 'collection' && (
            <label className="flex min-h-[40px] items-center gap-2 text-sm">
              <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={includeDecks} onChange={(e) => setIncludeDecks(e.target.checked)} />
              Include cards that are in my decks
            </label>
          )}
          <button className="btn btn-primary w-fit" disabled={busy === 'create'} onClick={create}>
            {busy === 'create' ? <Spinner /> : <Icon name="copy" size={18} />} Make link
          </button>
          {made && (
            <div className="rounded-lg border border-accent bg-accent/10 p-3 text-sm">
              <div className="mb-2 break-all font-mono text-xs">{made}</div>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-sm btn-primary" onClick={() => copyLink(made)}>
                  <Icon name="copy" size={16} /> Copy / send link
                </button>
                <a className="btn btn-sm" href={made} target="_blank" rel="noreferrer">
                  Open it
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {shares && shares.length > 0 && (
        <section>
          <h2 className="section-title mb-2">Your share links</h2>
          <ul className="flex flex-col gap-2">
            {shares.map((s) => (
              <li key={s.id} className="card flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{s.title}</div>
                  <div className="text-xs text-muted">
                    {s.kind === 'binder' ? 'Binder' : 'Collection'} · {plural(s.cards, 'card')} · updated {new Date(s.updated_at).toLocaleDateString()}
                  </div>
                </div>
                <button className="btn btn-sm" onClick={() => copyLink(shareUrl(s.token))}>
                  <Icon name="copy" size={16} /> Copy link
                </button>
                <button className="btn btn-sm" disabled={busy === s.id} onClick={() => refresh(s)} title="Replace the copy with your cards as they are now (same link)">
                  {busy === s.id ? <Spinner /> : <Icon name="flip" size={16} />} Update
                </button>
                <button className="btn btn-sm btn-danger" aria-label={`Stop sharing ${s.title}`} onClick={() => setRemoving(s)}>
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">A link shows the cards as they were when you made or last updated it. Tap Update after changes; the link stays the same.</p>
        </section>
      )}
      {shares === null && !setupNeeded && (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      )}

      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title="Stop sharing?"
        footer={
          <>
            <button className="btn" onClick={() => setRemoving(null)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!removing) return;
                await deleteShare(removing.id);
                setRemoving(null);
                toast.show({ message: 'Link deleted. It no longer opens.', tone: 'success' });
                await load();
              }}
            >
              Delete link
            </button>
          </>
        }
      >
        <p className="text-sm">The link for “{removing?.title}” stops working for anyone you sent it to. Your cards aren't affected.</p>
      </Dialog>
    </div>
  );
}

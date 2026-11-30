import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { updateSettings } from '../../db/repo';
import { PageHeader } from '../../components/EmptyState';
import { LABEL_FORMATS, formatLabel, validLabelFormat } from '../../lib/labels';
import type { Currency } from '../../db/types';
import { DEFAULT_LABEL_FORMAT } from '../../db/types';
import { clearLocalDatabase, exportBackup, exportManaBoxCsv, exportMoxfieldCsv, importBackup, parseBackup, type BackupFile } from '../../db/backup';
import { dateStamp, downloadText, readFileText } from '../../lib/download';
import { setMeta } from '../../db/db';
import { refreshStalePrices } from '../../scryfall/cache';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { loadDemoData } from './demo';
import { setAccountPassword, syncConfigured, sendMagicLink, signInWithPassword, signUpWithPassword, verifyEmailCode } from '../../sync/supabase';
import { signOut, syncEngine } from '../../sync';
import { useSyncState } from '../../components/SyncPill';
import { formatDateTime, timeAgo } from '../../lib/format';
import { write } from '../../db/write';
import { SYNCED_TABLES } from '../../db/types';
import { db } from '../../db/db';

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="card mb-4 scroll-mt-20 p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

function NumberSetting({ label, value, onSave, min, max, step = 1, suffix }: { label: string; value: number; onSave: (n: number) => void; min: number; max: number; step?: number; suffix?: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="flex-1">{label}</span>
      <input
        className="input w-24 text-right"
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          const n = Number(v);
          if (Number.isFinite(n) && n >= min && n <= max) onSave(n);
          else setV(String(value));
        }}
      />
      {suffix && <span className="w-6 text-muted">{suffix}</span>}
    </label>
  );
}

function SyncSection() {
  const s = useSyncState();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [method, setMethod] = useState<'password' | 'link'>('password');
  const [notice, setNotice] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  if (!syncConfigured) {
    return (
      <Section id="sync" title="Cloud sync">
        <p className="text-sm text-muted">
          Sync isn't set up. Add <code className="font-mono">VITE_SUPABASE_URL</code> and <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to your environment (see README, "Set up sync"). Everything works
          locally without it.
        </p>
      </Section>
    );
  }
  if (s.userId) {
    return (
      <Section id="sync" title="Cloud sync">
        <p className="text-sm">
          Signed in as <strong>{s.email}</strong>
        </p>
        <p className="text-sm text-muted">
          Status: {s.phase}
          {s.pending ? ` · ${s.pending} changes pending` : ''} · last synced {s.lastSyncedAt ? `${timeAgo(s.lastSyncedAt)} (${formatDateTime(s.lastSyncedAt)})` : 'never'}
        </p>
        {s.error && <p className="text-sm text-danger">{s.error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" onClick={() => void syncEngine.syncNow()} disabled={s.phase === 'syncing'}>
            {s.phase === 'syncing' ? <Spinner /> : null} Sync now
          </button>
          <button
            className="btn"
            onClick={async () => {
              await signOut();
              toast.show({ message: 'Signed out. Your data stays on this device.' });
            }}
          >
            Sign out
          </button>
        </div>
        <form
          className="mt-2 flex flex-col gap-2 border-t border-line pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (password !== password2) {
              setError("The two passwords don't match.");
              return;
            }
            setBusy(true);
            setError(null);
            setNotice(null);
            try {
              await setAccountPassword(password);
              setPassword('');
              setPassword2('');
              setNotice(`Password saved. On your other devices: Settings → Cloud sync → Email + password, sign in as ${s.email}.`);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="text-sm font-medium">Set a password</div>
          <p className="text-xs text-muted">Signed in with an email link? Set a password here, then sign in on your phone with your email and this password (no link needed). You can also change it here.</p>
          <input className="input" type="password" autoComplete="new-password" minLength={8} required placeholder="New password (8+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="New password" />
          <input className="input" type="password" autoComplete="new-password" minLength={8} required placeholder="Type it again" value={password2} onChange={(e) => setPassword2(e.target.value)} aria-label="Repeat new password" />
          <button className="btn self-start" disabled={busy || password.length < 8 || password2.length < 8}>
            {busy ? <Spinner /> : null} Save password
          </button>
          {notice && <p className="text-sm text-ok">{notice}</p>}
          {error && <p className="text-sm text-danger">{error}</p>}
        </form>
      </Section>
    );
  }
  return (
    <Section id="sync" title="Cloud sync">
      <p className="text-sm text-muted">Sign in to keep this collection the same on your phone and computer. Use the same email and password on every device.</p>
      <div className="flex gap-2" role="tablist">
        <button role="tab" aria-selected={method === 'password'} className={`btn btn-sm flex-1 ${method === 'password' ? 'btn-primary' : ''}`} onClick={() => setMethod('password')}>
          Email + password
        </button>
        <button role="tab" aria-selected={method === 'link'} className={`btn btn-sm flex-1 ${method === 'link' ? 'btn-primary' : ''}`} onClick={() => setMethod('link')}>
          Email link
        </button>
      </div>
      {method === 'password' ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const create = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'create';
            setBusy(true);
            setError(null);
            setNotice(null);
            try {
              if (create) {
                const r = await signUpWithPassword(email.trim(), password);
                if (r === 'confirm-email') setNotice('Account created. Open the confirmation email (any browser is fine), then come back here and tap Sign in.');
              } else {
                await signInWithPassword(email.trim(), password);
              }
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <input className="input" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            placeholder="Password (8+ characters)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label="Password"
          />
          <div className="flex gap-2">
            <button className="btn btn-primary flex-1" value="signin" disabled={busy || !email.includes('@') || password.length < 8}>
              {busy ? <Spinner /> : null} Sign in
            </button>
            <button className="btn flex-1" value="create" disabled={busy || !email.includes('@') || password.length < 8}>
              Create account
            </button>
          </div>
          <p className="text-xs text-muted">First time? Tap Create account once (on any device), confirm the email, then Sign in on each device.</p>
        </form>
      ) : (
        <>
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await sendMagicLink(email.trim());
              setSent(true);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <input className="input" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
          <button className="btn btn-primary" disabled={busy || !email.includes('@')}>
            {busy ? <Spinner /> : null} Email me a sign-in link
          </button>
        </form>
        {sent && (
          <form
            className="flex flex-col gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await verifyEmailCode(email.trim(), code);
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-sm">Check your email and tap the link (open it in this browser). If your email shows a 6-digit code, you can enter it here instead:</p>
            <div className="flex gap-2">
              <input className="input" inputMode="numeric" autoComplete="one-time-code" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Sign-in code" />
              <button className="btn" disabled={busy || code.trim().length < 6}>
                Verify
              </button>
            </div>
          </form>
        )}
        </>
      )}
      {notice && <p className="text-sm text-ok">{notice}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </Section>
  );
}

function StorageStatus() {
  const [info, setInfo] = useState<{ persisted: boolean | null; usage?: number; quota?: number }>({ persisted: null });
  useEffect(() => {
    (async () => {
      const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
      const est = navigator.storage?.estimate ? await navigator.storage.estimate() : undefined;
      setInfo({ persisted, usage: est?.usage, quota: est?.quota });
    })().catch(() => undefined);
  }, []);
  const mb = (n?: number) => (n == null ? '?' : `${(n / 1024 / 1024).toFixed(1)} MB`);
  return (
    <div className="text-sm">
      <p>
        Persistent storage:{' '}
        {info.persisted === null ? 'unknown' : info.persisted ? <span className="text-ok">granted (the browser won't evict your data)</span> : <span className="text-warn">not granted — install the app or back up regularly</span>}
      </p>
      <p className="text-muted">
        Using {mb(info.usage)} of {mb(info.quota)}
      </p>
      {info.persisted === false && (
        <button
          className="btn btn-sm mt-2"
          onClick={async () => {
            const ok = await navigator.storage?.persist?.();
            setInfo((i) => ({ ...i, persisted: Boolean(ok) }));
          }}
        >
          Request persistent storage
        </button>
      )}
    </div>
  );
}

export default function SettingsScreen() {
  const { settings, entries } = useCollection();
  const toast = useToast();
  const location = useLocation();
  const [customFormat, setCustomFormat] = useState(settings.labelFormat);
  const [refresh, setRefresh] = useState<{ done: number; total: number } | null>(null);
  const [demoMsg, setDemoMsg] = useState('');
  const [restore, setRestore] = useState<BackupFile | null>(null);
  const [restoreMode, setRestoreMode] = useState<'replace' | 'merge'>('merge');
  const [clearOpen, setClearOpen] = useState(false);
  const [clearText, setClearText] = useState('');
  const [clearCloud, setClearCloud] = useState(false);
  const [theme, setTheme] = useState<string>(() => document.documentElement.getAttribute('data-theme') ?? 'dark');
  const fileRef = useRef<HTMLInputElement>(null);
  const sync = useSyncState();

  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [location.hash]);

  const save = (patch: Parameters<typeof updateSettings>[0]) => updateSettings(patch).then(() => toast.show({ message: 'Saved', tone: 'success', duration: 1200 }));

  const doExport = async () => {
    const b = await exportBackup();
    downloadText(`bagkeeper-backup-${dateStamp()}.json`, JSON.stringify(b), 'application/json');
    await setMeta('lastBackupAt', Date.now());
    await setMeta('importsSinceBackup', 0);
    toast.show({ message: `Backup saved (${b.tables.entries.length} stacks)`, tone: 'success' });
  };

  const applyTheme = (t: string) => {
    setTheme(t);
    document.documentElement.setAttribute('data-theme', t);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f4f3ef' : '#16181c');
    try {
      localStorage.setItem('bk-theme', t);
    } catch {
      /* ignore */
    }
  };

  return (
    <div>
      <PageHeader title="Settings" />

      <SyncSection />

      <Section title="Bags & labels">
        <NumberSetting label="Default bag capacity" value={settings.defaultCapacity} min={1} max={2000} onSave={(n) => save({ defaultCapacity: Math.round(n) })} />
        <NumberSetting label="Max bags per row (0 = unlimited)" value={settings.maxBagsPerRow} min={0} max={500} onSave={(n) => save({ maxBagsPerRow: Math.round(n) })} />
        <label className="flex flex-col gap-1 text-sm">
          Label format
          <select
            className="select"
            value={LABEL_FORMATS.some((f) => f.value === settings.labelFormat) ? settings.labelFormat : 'custom'}
            onChange={(e) => {
              if (e.target.value !== 'custom') {
                setCustomFormat(e.target.value);
                void save({ labelFormat: e.target.value });
              }
            }}
          >
            {LABEL_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.example} {f.value === DEFAULT_LABEL_FORMAT ? '(default)' : ''}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input className="input flex-1 font-mono" value={customFormat} onChange={(e) => setCustomFormat(e.target.value)} aria-label="Custom label format" />
          <button className="btn btn-sm" disabled={!validLabelFormat(customFormat) || customFormat === settings.labelFormat} onClick={() => save({ labelFormat: customFormat })}>
            Use
          </button>
          <span className="w-full text-xs text-muted">
            Tokens: {'{box} {row} {pos} {pos2} {pos3}'} · preview: <span className="label-tag">{formatLabel(customFormat, 1, 2, 7)}</span>
            {!validLabelFormat(customFormat) && <span className="text-danger"> needs {'{box}'}, {'{row}'} and a position token</span>}
          </span>
        </div>
        <p className="text-xs text-muted">Changing the format changes every label shown in the app. Old QR codes in the default format keep working.</p>
      </Section>

      <Section title="Bag health">
        <NumberSetting label="Low below" value={settings.lowPct} min={1} max={99} suffix="%" onSave={(n) => save({ lowPct: n })} />
        <NumberSetting label="Nearly full at" value={settings.nearlyFullPct} min={1} max={100} suffix="%" onSave={(n) => save({ nearlyFullPct: n })} />
        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={settings.countPulledAsInBag} onChange={(e) => save({ countPulledAsInBag: e.target.checked })} />
          Count pulled cards as still in their bag
        </label>
      </Section>

      <Section id="binder" title="Binder & scanning">
        <NumberSetting
          label="Binder: flag cards worth more than (USD, 0 = off)"
          value={settings.binderThreshold}
          min={0}
          max={10000}
          step={0.01}
          onSave={(n) => save({ binderThreshold: n })}
        />
        <NumberSetting
          label="Highlight prices of at least (USD, 0 = off)"
          value={settings.sleeveThreshold}
          min={0}
          max={10000}
          step={0.01}
          onSave={(n) => save({ sleeveThreshold: n })}
        />
        <p className="text-xs text-muted">
          Uses the TCGplayer market price from Scryfall, for the card's finish. Imports offer to send these cards straight to the{' '}
          <Link className="text-accent underline" to="/binder">
            Binder
          </Link>
          , and the Binder page lists any still in bags.
        </p>
        <label className="flex flex-col gap-1 text-sm">
          Top of your pile (card 1) when importing
          <select className="select" value={settings.stackOrder} onChange={(e) => save({ stackOrder: e.target.value as 'reversed' | 'scan' })}>
            <option value="reversed">Last card in the list</option>
            <option value="scan">First card in the list</option>
          </select>
        </label>
      </Section>

      <Section title="Prices">
        <label className="flex items-center gap-3 text-sm">
          <span className="flex-1">Currency</span>
          <select className="select" value={settings.currency} onChange={(e) => save({ currency: e.target.value as Currency })}>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
            <option value="CAD">CAD (estimate)</option>
          </select>
        </label>
        <NumberSetting label="USD → CAD multiplier (estimate)" value={settings.cadMultiplier} min={0.1} max={10} step={0.01} onSave={(n) => save({ cadMultiplier: n })} />
        <div>
          <button
            className="btn"
            disabled={!!refresh}
            onClick={async () => {
              setRefresh({ done: 0, total: 0 });
              try {
                const n = await refreshStalePrices((done, total) => setRefresh({ done, total }));
                toast.show({ message: n ? `Refreshed prices for ${n} cards` : 'All prices are less than 7 days old', tone: 'success' });
              } catch (e) {
                toast.show({ message: `Price refresh failed: ${(e as Error).message}`, tone: 'error' });
              } finally {
                setRefresh(null);
              }
            }}
          >
            {refresh ? <Spinner /> : null} Refresh prices
          </button>
          <p className="mt-1 text-xs text-muted">Re-fetches cards whose data is older than 7 days, 75 at a time.</p>
          {refresh && refresh.total > 0 && (
            <div className="mt-2">
              <ProgressBar value={refresh.done} max={refresh.total} label="Refreshing" />
            </div>
          )}
        </div>
      </Section>

      <Section title="Appearance">
        <div className="flex gap-2" role="radiogroup" aria-label="Theme">
          {['dark', 'light'].map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} className={`chip ${theme === t ? 'border-accent bg-accent/15' : ''}`} onClick={() => applyTheme(t)}>
              {t === 'dark' ? 'Dark' : 'Light'}
            </button>
          ))}
        </div>
      </Section>

      <Section id="backup" title="Backup & export">
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" onClick={doExport}>
            Export backup (JSON)
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Import backup…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                setRestore(parseBackup(await readFileText(f)));
              } catch (err) {
                toast.show({ message: (err as Error).message, tone: 'error' });
              }
            }}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-sm" disabled={!entries.length} onClick={async () => downloadText(`bagkeeper-moxfield-${dateStamp()}.csv`, await exportMoxfieldCsv(), 'text/csv')}>
            Export Moxfield CSV
          </button>
          <button className="btn btn-sm" disabled={!entries.length} onClick={async () => downloadText(`bagkeeper-manabox-${dateStamp()}.csv`, await exportManaBoxCsv(), 'text/csv')}>
            Export ManaBox CSV
          </button>
        </div>
        <StorageStatus />
      </Section>

      <Section title="Demo & reset">
        <div className="flex flex-wrap gap-2">
          <button
            className="btn"
            disabled={!!demoMsg}
            onClick={async () => {
              try {
                const r = await loadDemoData(setDemoMsg);
                toast.show({ message: `Demo loaded: ${r.cards} cards in ${r.bags} bags`, tone: 'success' });
              } catch (e) {
                setDemoMsg('');
                toast.show({ message: (e as Error).message, tone: 'error' });
              }
            }}
          >
            {demoMsg ? <Spinner /> : null} Load demo data
          </button>
          <button className="btn btn-danger" onClick={() => setClearOpen(true)}>
            Clear all data…
          </button>
        </div>
        {demoMsg && <p className="text-sm text-muted">{demoMsg}</p>}
        <p className="text-xs text-muted">Demo data adds 2 boxes, 12 bags and ~150 real cards (looked up on Scryfall).</p>
      </Section>

      <Section title="History">
        <Link className="btn w-fit" to="/history">
          Undo history (last 50 actions)
        </Link>
      </Section>

      <Dialog
        open={!!restore}
        onClose={() => setRestore(null)}
        title="Restore backup?"
        footer={
          <>
            <button className="btn" onClick={() => setRestore(null)}>
              Cancel
            </button>
            <button
              className={`btn ${restoreMode === 'replace' ? 'btn-danger' : 'btn-primary'}`}
              onClick={async () => {
                if (!restore) return;
                const r = await importBackup(restore, restoreMode, Boolean(sync.userId));
                setRestore(null);
                toast.show({ message: `Restored ${r.entries} stacks in ${r.bags} bags`, tone: 'success' });
              }}
            >
              {restoreMode === 'replace' ? 'Replace everything' : 'Merge'}
            </button>
          </>
        }
      >
        {restore && (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              Backup from {formatDateTime(Date.parse(restore.exportedAt))}: {restore.tables.boxes.length} boxes, {restore.tables.bags.length} bags, {restore.tables.entries.length} stacks (
              {restore.tables.entries.reduce((s, e) => s + e.quantity, 0)} cards).
            </p>
            <label className="flex items-start gap-2">
              <input type="radio" name="mode" className="mt-1" checked={restoreMode === 'merge'} onChange={() => setRestoreMode('merge')} />
              <span>
                <strong>Merge</strong> — add the backup to what's here; where both have the same item, the newer one wins.
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="mode" className="mt-1" checked={restoreMode === 'replace'} onChange={() => setRestoreMode('replace')} />
              <span>
                <strong>Replace</strong> — this device becomes exactly the backup. Anything not in the backup is deleted.
              </span>
            </label>
          </div>
        )}
      </Dialog>

      <Dialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Clear all data?"
        footer={
          <button
            className="btn btn-danger"
            disabled={clearText !== 'DELETE'}
            onClick={async () => {
              if (clearCloud && sync.userId) {
                // Tombstone everything so other devices delete it too, then push.
                await write(async (w) => {
                  for (const t of SYNCED_TABLES) await w.bulkRemove(t, (await db.syncedTable(t).toCollection().primaryKeys()) as string[]);
                });
                await syncEngine.syncNow();
              } else if (sync.userId) {
                await signOut();
              }
              await clearLocalDatabase();
              try {
                sessionStorage.clear();
              } catch {
                /* ignore */
              }
              window.location.hash = '#/';
              window.location.reload();
            }}
          >
            Delete everything
          </button>
        }
      >
        <div className="flex flex-col gap-3 text-sm">
          <p>This deletes every box, bag, card, pull list and setting on this device. Export a backup first if you might want it back.</p>
          {sync.userId && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={clearCloud} onChange={(e) => setClearCloud(e.target.checked)} />
              Also delete my cloud data (otherwise you're signed out and the cloud copy is kept)
            </label>
          )}
          <label className="flex flex-col gap-1">
            Type DELETE to confirm
            <input className="input font-mono" value={clearText} onChange={(e) => setClearText(e.target.value)} autoCapitalize="characters" />
          </label>
        </div>
      </Dialog>
    </div>
  );
}

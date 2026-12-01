import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '../components/Icon';
import { SyncPill } from '../components/SyncPill';
import { useCollection, useOnline } from '../db/hooks';
import { ProgressBar } from '../components/FillBar';
import { ensureCards } from '../scryfall/cache';
import { onBagsBecameLow } from '../db/repo';
import { useToast } from '../components/Toast';
import { FirstSyncDialog } from './settings/FirstSyncDialog';
import { getMeta } from '../db/db';
import { DAILY_PRICE_AGE_MS } from '../scryfall/cache';
import { PRICES_UPDATED_KEY, describeUpdate, runPriceUpdate } from '../prices/update';

const TABS: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Search', icon: 'search' },
  { to: '/browse', label: 'Browse', icon: 'grid' },
  { to: '/import', label: 'Import', icon: 'import' },
  { to: '/storage', label: 'Storage', icon: 'box' },
  { to: '/more', label: 'More', icon: 'more' },
];

const SIDEBAR: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Search', icon: 'search' },
  { to: '/browse', label: 'Browse', icon: 'grid' },
  { to: '/import', label: 'Import', icon: 'import' },
  { to: '/add', label: 'Quick add', icon: 'plus' },
  { to: '/storage', label: 'Storage', icon: 'box' },
  { to: '/binder', label: 'Binder', icon: 'layers' },
  { to: '/my-decks', label: 'My decks', icon: 'deck' },
  { to: '/pull', label: 'Pull lists', icon: 'pull' },
  { to: '/decks', label: 'Deck ideas', icon: 'layers' },
  { to: '/complete', label: 'Precons & sets', icon: 'check' },
  { to: '/prices', label: 'Price changes', icon: 'trend' },
  { to: '/share', label: 'Share', icon: 'copy' },
  { to: '/consolidate', label: 'Consolidate', icon: 'merge' },
  { to: '/stats', label: 'Stats', icon: 'chart' },
  { to: '/import/history', label: 'Import history', icon: 'history' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

function isActive(pathname: string, to: string, sidebar = false): boolean {
  if (to === '/') return pathname === '/';
  if (to === '/more') return ['/more', '/stats', '/pull', '/settings', '/add', '/consolidate', '/history', '/labels', '/decks', '/prices', '/share'].some((p) => pathname.startsWith(p));
  if (to === '/storage') return pathname.startsWith('/storage') || (pathname.startsWith('/bag') && !pathname.startsWith('/bag/binder')) || (!sidebar && (pathname.startsWith('/binder') || pathname.startsWith('/my-decks') || pathname.startsWith('/tasks')));
  if (to === '/import') return pathname === '/import';
  return pathname.startsWith(to);
}

/** Fetches card data for entries that aren't in the local cache yet (e.g. after syncing to a new device). */
function CardFetcher() {
  const { missingCardIds } = useCollection();
  const online = useOnline();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failedAt, setFailedAt] = useState(0);
  const key = missingCardIds.slice(0, 5).join(',') + missingCardIds.length;
  useEffect(() => {
    if (!online || !missingCardIds.length || Date.now() - failedAt < 60000) return;
    let cancelled = false;
    setProgress({ done: 0, total: missingCardIds.length });
    ensureCards(missingCardIds, undefined, (done, total) => !cancelled && setProgress({ done, total }))
      .catch(() => setFailedAt(Date.now()))
      .finally(() => !cancelled && setProgress(null));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, online]);
  if (!progress) return null;
  return (
    <div className="no-print border-b border-line bg-surface px-4 py-2">
      <ProgressBar value={progress.done} max={progress.total} label="Fetching card data from Scryfall" />
    </div>
  );
}

/** Once a day (app open, online): updates the prices of owned cards and says what to move in or out of the Binder. */
function PriceUpdater() {
  const { loaded, entries, missingCardIds, settings } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const navigate = useNavigate();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const ready = loaded && online && settings.autoUpdatePrices && entries.length > 0 && missingCardIds.length === 0;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const last = await getMeta<number>(PRICES_UPDATED_KEY, 0);
      if (cancelled || Date.now() - last < DAILY_PRICE_AGE_MS) return;
      try {
        const result = await runPriceUpdate((done, total) => !cancelled && total > 0 && setProgress(done < total ? { done, total } : null));
        for (const t of describeUpdate(result, settings.binderThreshold).slice(0, 2))
          toast.show({ message: t.message, tone: t.tone, duration: 12000, action: { label: t.label, onClick: () => navigate(t.to) } });
      } catch {
        /* offline or Scryfall busy: try again next time the app opens */
      } finally {
        if (!cancelled) setProgress(null);
      }
    }, 4000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  if (!progress) return null;
  return (
    <div className="no-print border-b border-line bg-surface px-4 py-2">
      <ProgressBar value={progress.done} max={progress.total} label="Updating prices" />
    </div>
  );
}

function LowBagToasts() {
  const toast = useToast();
  const navigate = useNavigate();
  const { labelOf } = useCollection();
  useEffect(
    () =>
      onBagsBecameLow((bags) => {
        for (const b of bags.slice(0, 2)) {
          toast.show({
            message: `${labelOf(b.id)} is low (${b.physical + b.reserved}/${b.capacity}). Consolidate?`,
            tone: 'warn',
            action: { label: 'Plan', onClick: () => navigate(`/consolidate?bag=${b.id}`) },
            duration: 9000,
          });
        }
      }),
    [toast, navigate, labelOf],
  );
  return null;
}

export function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const online = useOnline();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="min-h-[100dvh] min-[900px]:pl-60">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface min-[900px]:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Bagkeeper</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2" aria-label="Main">
          {SIDEBAR.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === '/' || t.to === '/import'}
              className={() =>
                `flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm ${isActive(pathname, t.to, true) && t.to !== '/more' ? 'bg-raised font-semibold text-ink' : 'text-muted hover:bg-raised hover:text-ink'}`
              }
            >
              <Icon name={t.icon} />
              {t.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-3">
          <SyncPill />
        </div>
      </aside>

      <header className="no-print sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-bg/95 px-4 py-2 pt-safe backdrop-blur min-[900px]:hidden">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7" />
        <span className="flex-1 font-bold tracking-tight">Bagkeeper</span>
        <SyncPill />
      </header>

      {!online && (
        <div className="no-print border-b border-warn/40 bg-warn/10 px-4 py-2 text-sm text-warn" role="status">
          You're offline. Search and browsing keep working; Scryfall lookups and sync resume when you reconnect.
        </div>
      )}
      <CardFetcher />
      <PriceUpdater />
      <LowBagToasts />
      <FirstSyncDialog />

      <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-4 min-[900px]:pb-10">{children}</main>

      <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-safe backdrop-blur min-[900px]:hidden" aria-label="Main">
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {TABS.map((t) => {
            const active = isActive(pathname, t.to);
            return (
              <NavLink key={t.to} to={t.to} className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] ${active ? 'text-accent' : 'text-muted'}`} aria-current={active ? 'page' : undefined}>
                <Icon name={t.icon} size={22} />
                {t.label}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

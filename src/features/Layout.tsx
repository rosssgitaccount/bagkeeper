import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { SyncPill } from '../components/SyncPill';
import { useCollection, useOnline } from '../db/hooks';
import { ProgressBar } from '../components/FillBar';
import { ensureCards } from '../scryfall/cache';
import { onBagsBecameLow } from '../db/repo';
import { useToast } from '../components/Toast';
import { FirstSyncDialog } from './settings/FirstSyncDialog';
import { getMeta, setMeta } from '../db/db';
import { CardSwipeHost } from '../components/CardSwipe';
import { DAILY_PRICE_AGE_MS } from '../scryfall/cache';
import { CARD_DETAILS_KEY, PRICES_UPDATED_KEY, describeUpdate, runPriceUpdate } from '../prices/update';
import { SectionTabs, useNavCounts } from '../components/SectionTabs';
import { BOTTOM_TABS, NAV, locate } from './nav';

/** Sidebar: the sections fold open and closed; the one you're in is always open. */
function Sidebar({ pathname }: { pathname: string }) {
  const counts = useNavCounts();
  const here = locate(pathname).section?.id;
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('nav.open') ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem('nav.open', JSON.stringify([...next]));
      } catch {
        /* private mode */
      }
      return next;
    });
  const current = locate(pathname).item;
  return (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2" aria-label="Main">
      {NAV.filter((sec) => sec.id !== 'settings').map((sec) => {
        const isOpen = sec.id === here || open.has(sec.id);
        const single = sec.items.length === 1;
        if (single) {
          const t = sec.items[0];
          return (
            <Link
              key={sec.id}
              to={t.to}
              aria-current={current === t ? 'page' : undefined}
              className={`flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-sm font-semibold ${current === t ? 'bg-raised text-ink' : 'text-muted hover:bg-raised hover:text-ink'}`}
            >
              <Icon name={sec.icon} size={18} />
              {sec.label}
            </Link>
          );
        }
        return (
          <div key={sec.id}>
            <button
              type="button"
              className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold ${sec.id === here ? 'text-ink' : 'text-muted hover:bg-raised hover:text-ink'}`}
              aria-expanded={isOpen}
              onClick={() => sec.id !== here && toggle(sec.id)}
            >
              <Icon name={sec.icon} size={18} />
              <span className="flex-1 text-left">{sec.label}</span>
              {sec.id !== here && <Icon name="next" size={14} className={`transition-transform ${isOpen ? 'rotate-90' : ''}`} />}
            </button>
            {isOpen && (
              <div className="ml-[1.35rem] flex flex-col gap-0.5 border-l border-line pl-2">
                {sec.items.map((t) => {
                  const n = t.count ? counts[t.count] : 0;
                  return (
                    <Link
                      key={t.to}
                      to={t.to}
                      aria-current={current === t ? 'page' : undefined}
                      className={`flex min-h-[36px] items-center gap-2 rounded-lg px-2.5 text-sm ${current === t ? 'bg-raised font-semibold text-ink' : 'text-muted hover:bg-raised hover:text-ink'}`}
                    >
                      <span className="flex-1">{t.label}</span>
                      {t.count === 'tasks' && n > 0 ? (
                        <span className="rounded-full bg-warn px-1.5 text-xs font-bold tabular-nums text-black">{n}</span>
                      ) : t.count && n > 0 ? (
                        <span className="text-xs tabular-nums opacity-60">{n}</span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** Fetches card data for entries that aren't in the local cache yet (e.g. after syncing to a new device). */
function CardFetcher() {
  const { missingCardIds } = useCollection();
  const online = useOnline();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Bumped to try again (after a failure, when the app comes back to the front).
  const [attempt, setAttempt] = useState(0);
  const running = useRef(false);
  const latest = useRef(missingCardIds);
  latest.current = missingCardIds;
  // Ids already asked for this session (Scryfall may not know some; don't ask again in a loop),
  // and whether the next round should retry them all (after a failure, or "Try now").
  const tried = useRef(new Set<string>());
  const retryAll = useRef(true);
  const missingCount = missingCardIds.length;

  useEffect(() => {
    // One fetch at a time: while it runs, more cards arriving from a sync are picked up by the next round.
    if (!online || !missingCount || running.current) return;
    const ids = retryAll.current ? latest.current : latest.current.filter((id) => !tried.current.has(id));
    if (!ids.length) return;
    retryAll.current = false;
    running.current = true;
    let failed = false;
    setProgress({ done: 0, total: ids.length });
    ensureCards(ids, undefined, (done, total) => setProgress({ done, total }))
      .then(() => {
        for (const id of ids) tried.current.add(id);
        setFailure(null);
      })
      .catch((err) => {
        failed = true;
        retryAll.current = true;
        setFailure((err as Error)?.message || 'Scryfall did not answer');
      })
      .finally(() => {
        running.current = false;
        setProgress(null);
        // Next round: right away for cards that arrived meanwhile, after a pause after a failure.
        window.setTimeout(() => setAttempt((a) => a + 1), failed ? 30000 : 0);
      });
  }, [online, missingCount, attempt]);

  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && setAttempt((a) => a + 1);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
    };
  }, []);

  if (progress) {
    return (
      <div className="no-print border-b border-line bg-surface px-4 py-2">
        <ProgressBar value={progress.done} max={progress.total} label="Fetching card data from Scryfall" />
      </div>
    );
  }
  if (failure && missingCount > 0) {
    return (
      <div className="no-print flex flex-wrap items-center gap-2 border-b border-warn/40 bg-warn/10 px-4 py-2 text-sm">
        <span className="min-w-0 flex-1">
          {missingCount.toLocaleString()} card{missingCount === 1 ? '' : 's'} still need their details from Scryfall ({failure}). Trying again shortly.
        </span>
        <button
          className="btn btn-sm"
          onClick={() => {
            retryAll.current = true;
            setAttempt((a) => a + 1);
          }}
        >
          Try now
        </button>
      </div>
    );
  }
  return null;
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
      // Also as soon as some cards lack the details the promo / reprint filters need (kept since Dec 2026).
      const detailsDone = await getMeta<number>(CARD_DETAILS_KEY, 0);
      if (cancelled || (Date.now() - last < DAILY_PRICE_AGE_MS && detailsDone >= 1)) return;
      try {
        const result = await runPriceUpdate((done, total) => !cancelled && total > 0 && setProgress(done < total ? { done, total } : null));
        await setMeta(CARD_DETAILS_KEY, 1);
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

/**
 * An action that fails (e.g. "Box 3 already exists", or the device's storage is full) says so, instead of
 * the button just doing nothing. Background lookups that fail on a bad connection stay quiet.
 */
function FailedActionToasts() {
  const toast = useToast();
  useEffect(() => {
    let last = '';
    let lastAt = 0;
    const onRejection = (e: PromiseRejectionEvent) => {
      const err = e.reason as { name?: string; message?: string } | undefined;
      const message = typeof err?.message === 'string' ? err.message : typeof e.reason === 'string' ? e.reason : '';
      if (!message || err?.name === 'AbortError' || /failed to fetch|networkerror|load failed|network request failed/i.test(message)) return;
      if (message === last && Date.now() - lastAt < 5000) return;
      last = message;
      lastAt = Date.now();
      toast.show({ message: err?.name === 'QuotaExceededError' ? "This device's storage is full, so that wasn't saved. Free up space, then try again." : message, tone: 'error', duration: 8000 });
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [toast]);
  return null;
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

/** Where each page in the history was scrolled to (by history entry), for going back. */
const scrollByKey = new Map<string, number>();

/**
 * A new page starts at the top; Back and Forward return to where you were on that page (waiting a moment
 * for its cards to load, so the page is long enough).
 */
function useScrollMemory() {
  const location = useLocation();
  const navType = useNavigationType();
  const keyRef = useRef(location.key);
  const lastPath = useRef(location.pathname);
  useEffect(() => {
    let frame = 0;
    const save = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => scrollByKey.set(keyRef.current, window.scrollY));
    };
    window.addEventListener('scroll', save, { passive: true });
    return () => {
      window.removeEventListener('scroll', save);
      cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    keyRef.current = location.key;
    const samePage = lastPath.current === location.pathname;
    lastPath.current = location.pathname;
    const y = navType === 'POP' ? scrollByKey.get(location.key) : undefined;
    if (y === undefined) {
      if (!samePage) window.scrollTo(0, 0);
      return;
    }
    let tries = 0;
    let timer = 0;
    // Stop trying as soon as you scroll yourself.
    const stop = () => window.clearTimeout(timer);
    const restore = () => {
      window.scrollTo(0, y);
      if (Math.abs(window.scrollY - y) > 2 && tries++ < 20) timer = window.setTimeout(restore, 50);
    };
    restore();
    window.addEventListener('wheel', stop, { passive: true, once: true });
    window.addEventListener('touchstart', stop, { passive: true, once: true });
    window.addEventListener('keydown', stop, { once: true });
    return () => {
      stop();
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [location.key, location.pathname, navType]);
}

/** "/" (when you're not typing): the page's search box (a deck's add-a-card box), or Search. */
function useSearchShortcut() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      const box = () => document.querySelector<HTMLInputElement>('input[data-search-box]');
      const here = box();
      if (here) {
        here.focus();
        here.select();
        return;
      }
      navigate('/');
      let tries = 0;
      const focus = () => {
        const b = box();
        if (b) b.focus();
        else if (tries++ < 20) window.setTimeout(focus, 50);
      };
      focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);
}

export function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const online = useOnline();
  useScrollMemory();
  useSearchShortcut();
  return (
    <div className="min-h-[100dvh] min-[900px]:pl-60">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface min-[900px]:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Bagkeeper</span>
        </div>
        <Sidebar pathname={pathname} />
        <div className="flex items-center gap-2 border-t border-line p-3">
          <SyncPill />
          <span className="flex-1" />
          <NavLink to="/history" className={({ isActive }) => `icon-btn ${isActive ? 'text-ink' : 'text-muted'}`} aria-label="Undo history" title="Undo history">
            <Icon name="undo" size={18} />
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => `icon-btn ${isActive ? 'text-ink' : 'text-muted'}`} aria-label="Settings" title="Settings">
            <Icon name="settings" size={18} />
          </NavLink>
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
      <CardSwipeHost />
      <PriceUpdater />
      <LowBagToasts />
      <FailedActionToasts />
      <FirstSyncDialog />

      <main className={`mx-auto w-full ${pathname.startsWith('/cubes/') ? 'max-w-screen-2xl' : 'max-w-5xl'} px-4 pb-28 pt-4 min-[900px]:pb-10`}>
        <SectionTabs />
        <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
      </main>

      <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-safe backdrop-blur min-[900px]:hidden" aria-label="Main">
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {BOTTOM_TABS.map((t) => {
            const sec = locate(pathname).section?.id;
            const active = sec ? t.sections.includes(sec) : t.to === '/more' && pathname === '/more';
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

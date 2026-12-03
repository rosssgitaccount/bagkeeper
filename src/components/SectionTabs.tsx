import { Link, useLocation } from 'react-router-dom';
import { useCollection } from '../db/hooks';
import { locate, type NavItem } from '../features/nav';
import { Icon } from './Icon';
import { wantedCount } from '../decks/building';

/** Counts shown next to some menu items (bags, binder cards, decks, tasks to do, wishes). */
export function useNavCounts(): Record<NonNullable<NavItem['count']>, number> {
  const { bags, entries, pullLists, wishes, coverage } = useCollection();
  return {
    bags: bags.length,
    inbox: entries.reduce((s, e) => s + (e.locationType === 'inbox' ? e.quantity : 0), 0),
    binder: entries.reduce((s, e) => s + (e.locationType === 'binder' ? e.quantity : 0), 0),
    decks: pullLists.filter((p) => p.kind === 'deck' && p.format !== 'Cube' && p.status === 'active').length,
    cubes: pullLists.filter((p) => p.kind === 'deck' && p.format === 'Cube').length,
    tasks: entries.filter((e) => e.pendingMove).length,
    wishes: wantedCount(wishes, coverage),
  };
}

/** The pages of the current section as tabs across the top (Bags · Binders · Tasks …). */
export function SectionTabs() {
  const { pathname } = useLocation();
  const counts = useNavCounts();
  const { section, item: current } = locate(pathname);
  if (!section || !current || section.items.length < 2) return null;
  return (
    <nav className="no-print -mx-4 mb-3 overflow-x-auto px-4" aria-label={section.label}>
      <div className="flex w-max min-w-full gap-1 rounded-xl border border-line bg-surface p-1">
        {section.items.map((t) => {
          const active = t === current;
          const n = t.count ? counts[t.count] : 0;
          return (
            <Link
              key={t.to}
              to={t.to}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition-colors sm:text-sm ${active ? 'bg-accent text-accent-ink' : 'text-muted hover:bg-raised hover:text-ink'}`}
            >
              <Icon name={t.icon} size={16} className="hidden shrink-0 sm:block" />
              {t.label}
              {t.count === 'tasks' && n > 0 ? (
                <span className="rounded-full bg-warn px-1.5 text-xs font-bold tabular-nums text-black">{n}</span>
              ) : t.count && n > 0 ? (
                <span className="text-xs tabular-nums opacity-75">{n}</span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

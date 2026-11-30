import { NavLink } from 'react-router-dom';
import { useCollection } from '../db/hooks';
import { Icon, type IconName } from './Icon';

/** Switch between the places cards live: bags, the Binder, and built decks. */
export function StorageTabs() {
  const { bags, entries, pullLists } = useCollection();
  const binderCards = entries.reduce((s, e) => s + (e.locationType === 'binder' ? e.quantity : 0), 0);
  const decks = pullLists.filter((p) => p.kind === 'deck' && p.status === 'active').length;
  const tasks = entries.filter((e) => e.pendingMove).length;
  const tabs: { to: string; label: string; icon: IconName; count: number }[] = [
    { to: '/storage', label: 'Bags', icon: 'box', count: bags.length },
    { to: '/binder', label: 'Binder', icon: 'layers', count: binderCards },
    { to: '/my-decks', label: 'Decks', icon: 'deck', count: decks },
    { to: '/tasks', label: 'Tasks', icon: 'check', count: tasks },
  ];
  return (
    <nav className="no-print mb-3 grid grid-cols-4 gap-1 rounded-xl border border-line bg-surface p-1" aria-label="Storage">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          className={({ isActive }) =>
            `flex min-h-[40px] items-center justify-center gap-1 rounded-lg px-1 text-[13px] sm:gap-1.5 sm:px-2 sm:text-sm font-medium transition-colors ${isActive ? 'bg-accent text-accent-ink' : 'text-muted hover:bg-raised hover:text-ink'}`
          }
        >
          <Icon name={t.icon} size={16} className="hidden shrink-0 sm:block" />
          {t.label}
          {t.to === '/tasks' && t.count > 0 ? (
            <span className="rounded-full bg-warn px-1.5 text-xs font-bold tabular-nums text-black">{t.count}</span>
          ) : (
            <span className="text-xs tabular-nums opacity-75">{t.count}</span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

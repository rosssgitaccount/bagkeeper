import { Link } from 'react-router-dom';
import { Icon, type IconName } from '../../components/Icon';
import { PageHeader } from '../../components/EmptyState';

const LINKS: { to: string; label: string; icon: IconName; hint: string }[] = [
  { to: '/share', label: 'Share', icon: 'copy', hint: 'A link friends can open to see a binder or your collection' },
  { to: '/prices', label: 'Price changes', icon: 'trend', hint: 'What went up or down, and what to move in or out of the Binder' },
  { to: '/decks', label: 'Deck ideas', icon: 'layers', hint: 'Popular decks (MTGGoldfish, EDHREC) by how much you own' },
  { to: '/complete', label: 'Precons & sets', icon: 'check', hint: 'How close you are to rebuilding a precon or completing a set' },
  { to: '/wishlist', label: 'Wishlist', icon: 'heart', hint: 'Cards you are looking for (handy at a store), and wanted cards planned in binders' },
  { to: '/my-decks', label: 'My decks', icon: 'deck', hint: "Decks you have built: what's in them and what they're worth" },
  { to: '/pull', label: 'Pull lists', icon: 'pull', hint: 'Paste a decklist, get a pick list by bag' },
  { to: '/binder', label: 'Binder', icon: 'layers', hint: 'Valuable cards kept out of the bags' },
  { to: '/add', label: 'Quick add', icon: 'plus', hint: 'Add a single new pickup' },
  { to: '/stats', label: 'Stats', icon: 'chart', hint: 'Totals, value, colors, top cards' },
  { to: '/consolidate', label: 'Consolidate bags', icon: 'merge', hint: 'Merge low bags to free space' },
  { to: '/labels', label: 'Print labels', icon: 'print', hint: 'Stickers or bag inserts with QR codes; print ahead' },
  { to: '/import/history', label: 'Import history', icon: 'history', hint: 'Undo any import' },
  { to: '/history', label: 'Undo history', icon: 'undo', hint: 'The last 50 changes' },
  { to: '/settings', label: 'Settings', icon: 'settings', hint: 'Backup, sync, labels, thresholds' },
];

export default function MoreScreen() {
  return (
    <div>
      <PageHeader title="More" />
      <ul className="card divide-y divide-line">
        {LINKS.map((l) => (
          <li key={l.to}>
            <Link to={l.to} className="flex min-h-[60px] items-center gap-3 px-4 py-2 hover:bg-raised">
              <Icon name={l.icon} className="text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{l.label}</span>
                <span className="block truncate text-xs text-muted">{l.hint}</span>
              </span>
              <Icon name="next" className="text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

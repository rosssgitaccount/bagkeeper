// The app's menu, in one place: sections (the sidebar's fold-out groups, the phone's bottom bar and the
// More screen) and the pages in each (the tabs across the top of a section's pages).
import type { IconName } from '../components/Icon';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  hint: string;
  /** Paths that belong to this page (prefixes; '=' at the start means exactly). */
  match: string[];
  /** Small count shown next to it (see useNavCounts). */
  count?: 'bags' | 'inbox' | 'binder' | 'decks' | 'cubes' | 'tasks' | 'wishes';
}

export interface NavSection {
  id: 'collection' | 'add' | 'storage' | 'decks' | 'insights' | 'social' | 'settings';
  label: string;
  icon: IconName;
  items: NavItem[];
}

export const NAV: NavSection[] = [
  {
    id: 'collection',
    label: 'Collection',
    icon: 'search',
    items: [
      { to: '/', label: 'Search', icon: 'search', hint: 'Find any card and the bag it’s in', match: ['=/', '/card/'] },
      { to: '/browse', label: 'Browse', icon: 'grid', hint: 'Look through everything with filters', match: ['/browse'] },
      { to: '/wishlist', label: 'Wishlist', icon: 'heart', hint: 'Cards you’re looking for', match: ['/wishlist'], count: 'wishes' },
    ],
  },
  {
    id: 'add',
    label: 'Add cards',
    icon: 'import',
    items: [
      { to: '/import', label: 'Import', icon: 'import', hint: 'A scanned stack (ManaBox, Delver, CSV) or a pasted list', match: ['=/import'] },
      { to: '/add', label: 'Quick add', icon: 'plus', hint: 'One new card', match: ['/add'] },
      { to: '/import/history', label: 'Import history', icon: 'history', hint: 'Every import, and undo', match: ['/import/history', '/import/batch'] },
    ],
  },
  {
    id: 'storage',
    label: 'Storage',
    icon: 'box',
    items: [
      { to: '/storage', label: 'Bags', icon: 'box', hint: 'Boxes, rows and bags', match: ['/storage', '/bag/'], count: 'bags' },
      { to: '/bag/inbox', label: 'Inbox', icon: 'inbox', hint: 'New cards waiting to be bagged', match: ['/bag/inbox'], count: 'inbox' },
      { to: '/binder', label: 'Binders', icon: 'layers', hint: 'Valuable cards, page by page', match: ['/binder'], count: 'binder' },
      { to: '/tasks', label: 'Tasks', icon: 'check', hint: 'Moves still to do by hand', match: ['/tasks'], count: 'tasks' },
      { to: '/consolidate', label: 'Consolidate', icon: 'merge', hint: 'Merge low bags to free space', match: ['/consolidate'] },
      { to: '/labels', label: 'Labels', icon: 'print', hint: 'Stickers or bag inserts with QR codes', match: ['/labels'] },
    ],
  },
  {
    id: 'decks',
    label: 'Decks',
    icon: 'deck',
    items: [
      { to: '/my-decks', label: 'My decks', icon: 'deck', hint: 'Decks you’ve built and the cards in them', match: ['/my-decks'], count: 'decks' },
      { to: '/cubes', label: 'Cubes', icon: 'grid', hint: 'Your cubes, by color', match: ['/cubes'], count: 'cubes' },
      { to: '/pull', label: 'Pull lists', icon: 'pull', hint: 'Paste a decklist, get a pick list by bag', match: ['/pull'] },
      { to: '/decks', label: 'Deck ideas', icon: 'layers', hint: 'Popular decks by how much you own', match: ['/decks'] },
      { to: '/complete', label: 'Precons & sets', icon: 'check', hint: 'How close you are to a precon or a set', match: ['/complete'] },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    icon: 'chart',
    items: [
      { to: '/stats', label: 'Overview', icon: 'chart', hint: 'Value over time, totals, colors, top cards', match: ['/stats'] },
      { to: '/prices', label: 'Price changes', icon: 'trend', hint: 'What went up or down, and what to binder', match: ['/prices'] },
      { to: '/spares', label: 'Spares', icon: 'cards', hint: 'Extra copies to trade or sell', match: ['/spares'] },
      { to: '/sold', label: 'Sold', icon: 'trend', hint: 'Cards you sold and what they went for', match: ['/sold'] },
    ],
  },
  {
    id: 'social',
    label: 'Social',
    icon: 'copy',
    items: [{ to: '/share', label: 'Share links', icon: 'copy', hint: 'Let a friend see a binder or your collection', match: ['/share'] }],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'settings',
    items: [
      { to: '/settings', label: 'Settings', icon: 'settings', hint: 'Sync, backup, labels, prices', match: ['/settings'] },
      { to: '/history', label: 'Undo history', icon: 'undo', hint: 'The last 50 changes', match: ['/history'] },
    ],
  },
];

/** The phone's bottom bar: the everyday sections, then More for the rest. */
export const BOTTOM_TABS: { to: string; label: string; icon: IconName; sections: NavSection['id'][] }[] = [
  { to: '/', label: 'Collection', icon: 'search', sections: ['collection'] },
  { to: '/import', label: 'Add', icon: 'import', sections: ['add'] },
  { to: '/storage', label: 'Storage', icon: 'box', sections: ['storage'] },
  { to: '/my-decks', label: 'Decks', icon: 'deck', sections: ['decks'] },
  { to: '/more', label: 'More', icon: 'more', sections: ['insights', 'social', 'settings'] },
];

export function itemMatches(item: NavItem, pathname: string): boolean {
  return item.match.some((m) => {
    if (m.startsWith('=')) return pathname === m.slice(1);
    if (m.endsWith('/')) return pathname.startsWith(m);
    return pathname === m || pathname.startsWith(`${m}/`);
  });
}

/** The page (and its section) the path belongs to: the most specific match wins (/bag/inbox is the Inbox, not Bags). */
export function locate(pathname: string): { section?: NavSection; item?: NavItem } {
  let best: { section: NavSection; item: NavItem; len: number } | undefined;
  for (const section of NAV)
    for (const item of section.items)
      for (const m of item.match) {
        if (!itemMatches({ ...item, match: [m] }, pathname)) continue;
        const len = m.replace(/^=/, '').length;
        if (!best || len > best.len) best = { section, item, len };
      }
  return best ? { section: best.section, item: best.item } : {};
}

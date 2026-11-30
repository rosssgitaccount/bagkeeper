import { useCallback } from 'react';
import { useCollection } from '../db/hooks';
import type { LocationType } from '../db/types';

/** Names a location the way the app shows it: "B1-R2-07", "Binder", "Inbox", "Deck: Vampires". */
export function usePlaceLabel(): (type: LocationType, id: string) => string {
  const { labelOf, pullLists, bags } = useCollection();
  return useCallback(
    (type: LocationType, id: string) => {
      if (type === 'bag') return bags.some((b) => b.id === id) ? labelOf(id) : 'a deleted bag';
      if (type === 'binder') return 'Binder';
      if (type === 'inbox') return 'Inbox';
      const list = pullLists.find((p) => p.id === id);
      return list?.kind === 'deck' ? `Deck: ${list.name}` : `Out: ${list?.name ?? 'deck'}`;
    },
    [labelOf, pullLists, bags],
  );
}

/** Where to go to see a location. */
export function placePath(type: LocationType, id: string, label: string): string {
  if (type === 'bag') return `/bag/${encodeURIComponent(label)}`;
  if (type === 'binder') return '/binder';
  if (type === 'inbox') return '/bag/inbox';
  return label.startsWith('Deck: ') ? `/my-decks/${id}` : `/pull/${id}`;
}

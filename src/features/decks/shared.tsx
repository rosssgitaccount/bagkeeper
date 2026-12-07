import { useMemo } from 'react';
import { useCollection } from '../../db/hooks';
import type { Entry } from '../../db/types';
import { ownedByName, type OwnedCard, type PlaceInfo } from '../../decks/owned';

/** Your copies per card name, with the bags they're in. */
export function useOwnedByName(): Map<string, OwnedCard> {
  const { entries, cards, bags, boxes, labelOf } = useCollection();
  return useMemo(() => {
    const bagById = new Map(bags.map((b) => [b.id, b]));
    const boxNumber = new Map(boxes.map((b) => [b.id, b.number]));
    const placeOf = (e: Entry): PlaceInfo | null => {
      if (e.locationType === 'inbox') return { label: 'Inbox', to: '/bag/inbox', sort: 2e9 };
      if (e.locationType === 'binder') return { label: 'Binder', to: '/binder', sort: 2e9 - 1 };
      const bag = bagById.get(e.locationId);
      if (!bag) return null;
      const label = labelOf(bag.id);
      return { label, to: `/bag/${encodeURIComponent(label)}`, sort: (boxNumber.get(bag.boxId) ?? 999) * 1e6 + bag.row * 1e3 + bag.position };
    };
    return ownedByName(entries, cards, placeOf);
  }, [entries, cards, bags, boxes, labelOf]);
}

/** A thin bar showing how much of a deck you own. */
export function OwnedBar({ pct, className = '' }: { pct: number; className?: string }) {
  const tone = pct >= 0.75 ? 'bg-ok' : pct >= 0.4 ? 'bg-warn' : 'bg-muted/60';
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-raised ${className}`} aria-hidden>
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.round(pct * 100)}%` }} />
    </div>
  );
}

/** "2026-12-01" → "Dec 1" (with the year when it isn't this year). */
export function shortDate(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

export function pctText(pct: number): string {
  return `${Math.round(pct * 100)}%`;
}

import { useMemo, useState } from 'react';
import { useCollection } from '../db/hooks';
import { bindersOf } from '../storage/binders';
import { compareSlots, freeSpace } from '../storage/model';
import { BINDER_ID, INBOX_ID, type LocationType } from '../db/types';

export interface PickedLocation {
  type: LocationType;
  id: string;
}

/**
 * Bag selector: a filterable <select> of every bag ("B1-R2-07 · 52/75"), optionally with the Inbox.
 */
export function BagPicker({
  value,
  onChange,
  includeInbox = true,
  exclude,
  label = 'Bag',
  showSpace = true,
  includeDecks = false,
}: {
  value: PickedLocation | null;
  onChange: (v: PickedLocation | null) => void;
  includeInbox?: boolean;
  exclude?: string[];
  label?: string;
  showSpace?: boolean;
  /** Also offer your built decks (My decks). */
  includeDecks?: boolean;
}) {
  const { slots, labelOf, boxes, pullLists, settings } = useCollection();
  const binders = includeInbox ? bindersOf(settings) : [];
  const decks = includeDecks ? pullLists.filter((p) => p.kind === 'deck' && !exclude?.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const [filter, setFilter] = useState('');
  const options = useMemo(() => {
    const f = filter.trim().toUpperCase();
    return [...slots]
      .filter((s) => !exclude?.includes(s.id))
      .sort(compareSlots)
      .map((s) => ({ slot: s, label: labelOf(s.id) }))
      .filter((o) => !f || o.label.toUpperCase().includes(f));
  }, [slots, labelOf, filter, exclude]);
  const current = value ? `${value.type}:${value.id}` : '';
  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium" htmlFor="bag-picker">
        {label}
      </label>
      {slots.length > 12 && (
        <input className="input" placeholder="Filter bags (e.g. B1-R2)" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter bags" />
      )}
      <select
        id="bag-picker"
        className="select w-full"
        value={current}
        onChange={(e) => {
          const v = e.target.value;
          if (!v) return onChange(null);
          const [type, ...rest] = v.split(':');
          onChange({ type: type as LocationType, id: rest.join(':') });
        }}
      >
        <option value="">Choose…</option>
        {includeInbox && <option value={`inbox:${INBOX_ID}`}>Inbox (unbagged)</option>}
        {binders.map((b) => (
          <option key={b.id} value={`binder:${b.id}`}>
            {b.name}
            {b.id === BINDER_ID ? ' (binder for valuable cards)' : ' (binder)'}
          </option>
        ))}
        {decks.map((d) => (
          <option key={d.id} value={`out:${d.id}`}>
            Deck: {d.name}
          </option>
        ))}
        {boxes.length === 0 && <option disabled>No boxes yet</option>}
        {options.map(({ slot, label: l }) => (
          <option key={slot.id} value={`bag:${slot.id}`}>
            {l}
            {showSpace ? ` · ${slot.physical + slot.reserved}/${slot.capacity}${slot.status !== 'open' ? ` (${slot.status})` : ''}${freeSpace(slot) === 0 ? ' · no room' : ''}` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

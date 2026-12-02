import { Link } from 'react-router-dom';
import { sharedLanguage } from '../../lib/languages';
import type { ResultGroup } from '../../search/engine';
import type { SearchItem } from '../../search/matcher';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark } from '../../components/LanguagePicker';
import { ManaCost } from '../../components/ManaCost';
import { FINISH_LABEL, formatMoney, unitPrice } from '../../lib/format';
import { useCollection } from '../../db/hooks';

export function locationPath(item: SearchItem): string | undefined {
  if (item.entry.locationType === 'bag') return `/bag/${encodeURIComponent(item.locationLabel)}`;
  if (item.entry.locationType === 'inbox') return '/bag/inbox';
  if (item.entry.locationType === 'binder') return `/binder/${item.entry.locationId}`;
  return item.locationLabel.startsWith('Deck: ') ? `/my-decks/${item.entry.locationId}` : `/pull/${item.entry.locationId}`;
}

/** "B1-R2-07 ×3 · B2-R1-03 ×1 (foil)" */
export function LocationList({
  items,
  selectable,
  selected,
  onToggle,
}: {
  items: SearchItem[];
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (entryId: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      {items.map((item) => {
        const extra = item.entry.condition !== 'NM' ? item.entry.condition : '';
        const chip =
          item.entry.locationType === 'bag' ? <BagLabel label={item.locationLabel} size="sm" /> : <LocationChip label={item.locationLabel} />;
        const body = (
          <span className="inline-flex items-center gap-1 text-sm">
            {chip}
            <span className="font-semibold tabular-nums">×{item.entry.quantity}</span>
            <FoilMark finish={item.entry.finish} />
            <LangMark language={item.entry.language} />
            {extra && <span className="text-xs text-muted">({extra})</span>}
          </span>
        );
        if (selectable) {
          const on = selected?.has(item.entry.id) ?? false;
          return (
            <label key={item.entry.id} className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border px-2 ${on ? 'border-accent bg-accent/10' : 'border-line'}`}>
              <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--accent))]" checked={on} onChange={() => onToggle?.(item.entry.id)} />
              {body}
            </label>
          );
        }
        return (
          <Link key={item.entry.id} to={locationPath(item) ?? '#'} className="-my-2.5 inline-flex min-h-[44px] items-center rounded hover:opacity-90" onClick={(e) => e.stopPropagation()}>
            {body}
          </Link>
        );
      })}
    </div>
  );
}

export function ResultRow({
  group,
  selectable,
  selected,
  onToggle,
  onToggleGroup,
}: {
  group: ResultGroup;
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (entryId: string) => void;
  onToggleGroup?: (group: ResultGroup) => void;
}) {
  const { settings } = useCollection();
  const card = group.card;
  const price = unitPrice(card, group.items[0]?.entry.finish ?? 'nonfoil', settings);
  const allOn = selectable && group.items.every((i) => selected?.has(i.entry.id));
  const printings = printingsOf(group, settings);
  return (
    <div className="flex gap-3 border-b border-line py-3">
      {selectable ? (
        <label className="flex w-11 shrink-0 cursor-pointer items-start justify-center pt-1">
          <input type="checkbox" aria-label={`Select all copies of ${group.name}`} className="h-5 w-5 accent-[rgb(var(--accent))]" checked={allOn} onChange={() => onToggleGroup?.(group)} />
        </label>
      ) : null}
      <Link to={card ? `/card/${card.id}` : '#'} className="w-14 shrink-0" aria-label={`Open ${group.name}`}>
        <CardImage card={card} name={group.name} lang={sharedLanguage(group.items.filter((i) => i.entry.scryfallId === card?.id))} />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <Link to={card ? `/card/${card.id}` : '#'} className="-my-3 min-w-0 flex-1 py-3 font-semibold leading-tight hover:underline">
            {group.name}
          </Link>
          <ManaCost cost={card?.mana_cost} />
        </div>
        <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
          <span className="truncate">{card?.type_line}</span>
          {printings.length === 1 && price != null && <span>{formatMoney(price, settings.currency)}</span>}
          <span className="font-semibold text-ink">{group.total} owned</span>
          {printings.length > 1 && <span>{printings.length} printings</span>}
        </div>
        {printings.length === 1 ? (
          <div className="mt-2">
            {card && (
              <div className="mb-1 text-xs text-muted">
                {card.set_name} · <span className="uppercase">{card.set}</span> #{card.collector_number}
              </div>
            )}
            <LocationList items={group.items} selectable={selectable} selected={selected} onToggle={onToggle} />
          </div>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {printings.map((p) => (
              <li key={p.id} className="flex gap-2">
                <Link to={p.card ? `/card/${p.card.id}` : '#'} className="w-9 shrink-0" aria-label={`Open ${group.name} (${p.card?.set_name ?? 'printing'})`}>
                  <CardImage card={p.card} name={group.name} lang={p.items.every((x) => x.entry.language === p.items[0].entry.language) ? p.items[0].entry.language : undefined} />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-muted">
                    <span className="font-medium text-ink">{p.card?.set_name ?? 'Unknown printing'}</span>
                    {p.card && (
                      <>
                        {' '}
                        · <span className="uppercase">{p.card.set}</span> #{p.card.collector_number}
                      </>
                    )}
                    {p.price != null && <> · {formatMoney(p.price, settings.currency)}</>} · ×{p.total}
                  </div>
                  <div className="mt-1">
                    <LocationList items={p.items} selectable={selectable} selected={selected} onToggle={onToggle} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export interface Printing {
  id: string;
  card?: SearchItem['card'];
  items: SearchItem[];
  total: number;
  price: number | null;
}

/** The copies in a result split by printing (set + collector number), in the order they were found. */
export function printingsOf(group: ResultGroup, settings: Parameters<typeof unitPrice>[2]): Printing[] {
  const out = new Map<string, Printing>();
  for (const item of group.items) {
    const id = item.entry.scryfallId;
    let p = out.get(id);
    if (!p) {
      p = { id, card: item.card, items: [], total: 0, price: unitPrice(item.card, item.entry.finish, settings) };
      out.set(id, p);
    }
    p.items.push(item);
    p.total += item.entry.quantity;
  }
  return [...out.values()];
}

/** One slide of the flip-through mode: big image, big bag id, quantity, price, finish. */
export function FlipSlide({ item }: { item: SearchItem }) {
  const { settings } = useCollection();
  const price = unitPrice(item.card, item.entry.finish, settings);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-4">
      <div className="flex w-full flex-col items-center gap-1">
        {item.entry.locationType === 'bag' ? (
          <Link to={locationPath(item)!}>
            <BagLabel label={item.locationLabel} size="xl" />
          </Link>
        ) : (
          <span className="rounded-lg border border-dashed border-muted px-3 py-1 font-mono text-2xl font-bold text-muted">{item.locationLabel}</span>
        )}
      </div>
      <Link to={item.card ? `/card/${item.card.id}` : '#'} className="w-full max-w-[min(100%,52dvh)]">
        <CardImage card={item.card} name={item.name} size="normal" eager lang={item.entry.language} />
      </Link>
      <div className="w-full text-center">
        <div className="text-lg font-semibold">{item.name}</div>
        <div className="mt-1 flex flex-wrap justify-center gap-2 text-sm">
          <span className="rounded-md bg-raised px-2 py-1 font-semibold">×{item.entry.quantity}</span>
          <span className="rounded-md bg-raised px-2 py-1">{FINISH_LABEL[item.entry.finish]}</span>
          <span className="rounded-md bg-raised px-2 py-1">{formatMoney(price, settings.currency)}</span>
          <span className="rounded-md bg-raised px-2 py-1 uppercase">{item.card?.set}</span>
          {item.entry.condition !== 'NM' && <span className="rounded-md bg-raised px-2 py-1">{item.entry.condition}</span>}
        </div>
      </div>
    </div>
  );
}

export function flattenItems(groups: ResultGroup[]): SearchItem[] {
  return groups.flatMap((g) => g.items);
}

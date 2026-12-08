import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { copyText } from '../../lib/clipboard';
import { formatMoney, plural, unitPrice } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import { isBasicLand } from '../../pull/match';
import { findSpares } from '../../search/spares';
import type { SearchItem } from '../../search/matcher';
import { useDeviceState } from '../mydecks/CubeGrid';

const KEEPS = ['0', '1', '2', '4'] as const;
const MIN_PRICES = ['0', '0.5', '1', '5', '20'] as const;

/** Copies beyond the ones you keep: for a trade binder, a sale or a friend. */
export default function SparesScreen() {
  const { index, wishes, coverage, cards, settings, loaded } = useCollection();
  const toast = useToast();
  const [keep, setKeep] = useDeviceState<(typeof KEEPS)[number]>('spares.keep', () => '1');
  const [min, setMin] = useDeviceState<(typeof MIN_PRICES)[number]>('spares.min', () => '1');
  const [basics, setBasics] = useState(false);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(50);
  const query = normalizeName(useDeferredValue(q));

  const priceOf = useMemo(() => (i: SearchItem) => unitPrice(i.card, i.entry.finish, settings) ?? 0, [settings]);
  const all = useMemo(() => findSpares(index.items, wishes, coverage, cards, Number(keep), priceOf), [index, wishes, coverage, cards, keep, priceOf]);
  const rows = useMemo(
    () =>
      all
        .filter((r) => (basics || !isBasicLand(r.name)) && (!query || normalizeName(r.name).includes(query)))
        // Only the spare copies worth at least the amount chosen.
        .map((r) => {
          const copies = r.copies.filter((c) => c.price >= Number(min));
          return copies.length === r.copies.length ? r : { ...r, copies, spare: copies.reduce((t, c) => t + c.quantity, 0), value: copies.reduce((t, c) => t + c.price * c.quantity, 0) };
        })
        .filter((r) => r.spare > 0)
        .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)),
    [all, basics, min, query],
  );
  const copies = rows.reduce((t, r) => t + r.spare, 0);
  const value = rows.reduce((t, r) => t + r.value, 0);

  const copyList = async () => {
    const text = rows.map((r) => `${r.spare} ${r.name}${r.copies.length === 1 && r.copies[0].item.card ? ` (${r.copies[0].item.card.set.toUpperCase()}) ${r.copies[0].item.card.collector_number}` : ''} · ${formatMoney(r.value / r.spare, settings.currency)}`).join('\n');
    const ok = await copyText(text);
    toast.show({ message: ok ? `Copied ${plural(rows.length, 'card')}` : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  return (
    <div>
      <PageHeader title="Spares">
        <button className="btn btn-sm" disabled={!rows.length} onClick={copyList}>
          <Icon name="copy" size={16} /> Copy list
        </button>
      </PageHeader>
      <p className="mb-3 text-sm text-muted">
        Copies beyond the ones you keep, for trading or selling. Copies in decks and cubes are in use, copies planned for decks you're building are set aside, and of the rest you keep the most valuable ones; the cheapest
        are listed as spare.
      </p>
      <div className="card mb-3 flex flex-wrap items-center gap-3 p-3 text-sm">
        <label className="flex items-center gap-2">
          Keep
          <select className="select h-9 min-h-[36px] w-auto py-0" value={keep} onChange={(e) => setKeep(e.target.value as (typeof KEEPS)[number])}>
            {KEEPS.map((k) => (
              <option key={k} value={k}>
                {k === '0' ? 'none' : k === '4' ? '4 (a playset)' : k}
              </option>
            ))}
          </select>
          of each card outside decks
        </label>
        <label className="flex items-center gap-2">
          Worth at least
          <select className="select h-9 min-h-[36px] w-auto py-0" value={min} onChange={(e) => setMin(e.target.value as (typeof MIN_PRICES)[number])}>
            {MIN_PRICES.map((m) => (
              <option key={m} value={m}>
                {m === '0' ? 'anything' : formatMoney(Number(m), settings.currency)}
              </option>
            ))}
          </select>
          a copy
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={basics} onChange={(e) => setBasics(e.target.checked)} />
          Basic lands
        </label>
        <input className="input h-9 min-h-[36px] min-w-[10rem] flex-1" placeholder="Card name" aria-label="Filter by card name" value={q} onChange={(e) => (setQ(e.target.value), setShown(50))} />
      </div>
      {loaded && !rows.length ? (
        <EmptyState icon="cards" title="No spares">
          {all.length ? 'Nothing matches these choices.' : 'You keep every copy you have.'}
        </EmptyState>
      ) : (
        <>
          <p className="mb-2 text-sm">
            <b>{plural(copies, 'spare copy', 'spare copies')}</b> of {plural(rows.length, 'card')}, worth about <b>{formatMoney(value, settings.currency)}</b>.
          </p>
          <ul className="card divide-y divide-line" data-swipe="spares" data-swipe-title="Spares">
            {rows.slice(0, shown).map((r) => (
              <li key={r.key} className="flex items-start gap-3 px-3 py-2">
                <Link to={r.card ? `/card/${r.card.id}` : '#'} className="w-10 shrink-0" aria-label={`Open ${r.name}`}>
                  <CardImage card={r.copies[0]?.item.card ?? r.card} name={r.name} lang={r.copies[0]?.item.entry.language} />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <Link to={r.card ? `/card/${r.card.id}` : '#'} className="min-w-0 flex-1 truncate font-medium hover:underline">
                      {r.name}
                    </Link>
                    <span className="shrink-0 font-semibold tabular-nums">{formatMoney(r.value, settings.currency)}</span>
                  </div>
                  <div className="text-xs text-muted">
                    <b className="text-ok">{r.spare} spare</b> of {r.owned}
                    {r.inDecks > 0 && <> · {r.inDecks} in decks</>}
                    {r.planned > 0 && <> · {r.planned} planned for decks</>}
                    {r.kept > 0 && <> · {r.kept} kept</>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                    {r.copies.map((c) => (
                      <span key={c.item.entry.id} className="flex items-center gap-1">
                        {c.item.entry.locationType === 'bag' ? <BagLabel size="sm" label={c.item.locationLabel} to={`/bag/${encodeURIComponent(c.item.locationLabel)}`} /> : <LocationChip label={c.item.locationLabel} />}
                        <span className="text-muted">
                          {c.quantity > 1 ? `×${c.quantity} ` : ''}
                          {c.item.card?.set.toUpperCase()}
                          {c.item.entry.finish !== 'nonfoil' ? ` ${c.item.entry.finish}` : ''}
                          {c.item.entry.language !== 'en' ? ` ${c.item.entry.language.toUpperCase()}` : ''} · {formatMoney(c.price, settings.currency)}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {rows.length > shown && (
            <button className="btn btn-sm btn-ghost mt-2" onClick={() => setShown(shown + 100)}>
              Show more ({rows.length - shown} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}

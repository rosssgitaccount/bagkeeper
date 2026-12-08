import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { CardImage } from '../../components/CardImage';
import { useToast } from '../../components/Toast';
import { copyText } from '../../lib/clipboard';
import { formatMoney, unitPrice } from '../../lib/format';
import { cacheScryfallCards, getSets } from '../../scryfall/cache';
import { scryfall } from '../../scryfall/client';
import type { CachedCard } from '../../db/types';
import type { ScryfallSet } from '../../scryfall/types';
import { OwnedBar, pctText } from '../decks/shared';
import { useSwipeCards } from '../../components/CardSwipe';
import { CardSizeControl, cardColumns, useCardSize } from '../../components/CardSize';

type Show = 'all' | 'have' | 'missing';

/** One set, every printing in it, marked have / missing. */
export default function SetScreen() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { index, settings } = useCollection();
  const [set, setSet] = useState<ScryfallSet | null>(null);
  const [cards, setCards] = useState<CachedCard[] | null>(null);
  const [error, setError] = useState('');
  const [show, setShow] = useSessionState<Show>('set.show', 'all');
  const [grid, setGrid] = useSessionState('set.grid', true);

  useEffect(() => {
    let alive = true;
    void getSets()
      .then((all) => alive && setSet(all.find((s) => s.code.toLowerCase() === code.toLowerCase()) ?? null))
      .catch(() => undefined);
    scryfall
      .searchAll(`e:${code} include:extras`, { unique: 'prints', order: 'set' })
      .then((found) => cacheScryfallCards(found))
      .then((c) => alive && setCards(c.sort((a, b) => collectorOrder(a.collector_number, b.collector_number))))
      .catch(() => alive && setError("Couldn't load this set from Scryfall. Check your connection."));
    return () => {
      alive = false;
    };
  }, [code]);

  // Copies you own per collector number in this set.
  const owned = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of index.items) {
      if (i.entry.locationType === 'out' || i.card?.set.toLowerCase() !== code.toLowerCase()) continue;
      m.set(i.card.collector_number, (m.get(i.card.collector_number) ?? 0) + i.entry.quantity);
    }
    return m;
  }, [index, code]);

  const { px } = useCardSize();
  useSwipeCards(cards);
  const name = set?.name ?? code.toUpperCase();
  if (!cards) {
    return (
      <div>
        <PageHeader title={name} back={() => navigate(-1)} />
        {error ? <p className="card p-4 text-sm text-muted">{error}</p> : <Spinner className="mx-auto my-12 block h-6 w-6" />}
      </div>
    );
  }
  const have = cards.filter((c) => owned.has(c.collector_number)).length;
  const total = Math.max(cards.length, have);
  const missing = cards.filter((c) => !owned.has(c.collector_number));
  const missingValue = missing.reduce((t, c) => t + (unitPrice(c, 'nonfoil', settings) ?? unitPrice(c, 'foil', settings) ?? 0), 0);
  const shown = show === 'have' ? cards.filter((c) => owned.has(c.collector_number)) : show === 'missing' ? missing : cards;

  const copyMissing = async () => {
    const ok = await copyText(missing.map((c) => `1 ${c.name} (${c.set.toUpperCase()}) ${c.collector_number}`).join('\n'));
    toast.show({ message: ok ? `Copied ${missing.length} missing cards` : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  return (
    <div>
      <PageHeader title={name} back={() => navigate(-1)} />
      <div className="card mb-3 p-4">
        <div className="text-xs text-muted">
          {code.toUpperCase()}
          {set?.released_at && ` · ${set.released_at}`}
          {set?.set_type && ` · ${set.set_type.replace(/_/g, ' ')}`}
        </div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="text-2xl font-bold tabular-nums">
            {have}/{total}
          </span>
          <span className="text-sm text-muted">cards · {pctText(total ? have / total : 0)}</span>
        </div>
        <OwnedBar pct={total ? have / total : 0} className="mt-2" />
        <p className="mt-2 text-xs text-muted">
          {missing.length ? `${missing.length} to go, about ${formatMoney(missingValue, settings.currency)} at today's prices (one of each).` : 'You have every card in this set.'} Each printing (collector number) counts once.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn" disabled={!missing.length} onClick={copyMissing}>
            <Icon name="copy" size={18} /> Copy missing cards
          </button>
          <a className="btn" href={`https://scryfall.com/sets/${code}`} target="_blank" rel="noreferrer">
            Scryfall
          </a>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(['all', 'have', 'missing'] as Show[]).map((s) => (
          <button key={s} className="chip" aria-pressed={show === s} onClick={() => setShow(s)}>
            {s === 'all' ? `All (${cards.length})` : s === 'have' ? `Have (${have})` : `Missing (${missing.length})`}
          </button>
        ))}
        <span className="flex-1" />
        {grid && <CardSizeControl />}
        <button className="icon-btn" aria-label={grid ? 'List view' : 'Grid view'} onClick={() => setGrid(!grid)}>
          <Icon name={grid ? 'list' : 'grid'} />
        </button>
      </div>
      {grid ? (
        <div className="grid gap-2 pb-6" style={{ gridTemplateColumns: cardColumns(px) }} data-swipe="set" data-swipe-title={set?.name}>
          {shown.map((c) => {
            const q = owned.get(c.collector_number) ?? 0;
            return (
              <Link key={c.id} to={`/card/${c.id}`} className={`relative block ${q ? '' : 'opacity-40 grayscale'}`} title={`${c.name} · #${c.collector_number}${q ? ` · you have ${q}` : ' · missing'}`}>
                <CardImage card={c} name={c.name} />
                <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-[11px] font-bold text-white">#{c.collector_number}</span>
                {q > 0 && <span className="absolute right-1 top-1 rounded bg-black/75 px-1 text-xs font-bold text-white">×{q}</span>}
              </Link>
            );
          })}
        </div>
      ) : (
        <ul className="card mb-6 divide-y divide-line" data-swipe="set" data-swipe-title={set?.name}>
          {shown.map((c) => {
            const q = owned.get(c.collector_number) ?? 0;
            return (
              <li key={c.id}>
                <Link to={`/card/${c.id}`} className="flex items-center gap-3 px-3 py-2 hover:bg-raised">
                  <span className="w-12 shrink-0 text-right font-mono text-xs text-muted">#{c.collector_number}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</span>
                  <span className="shrink-0 text-xs text-muted tabular-nums">{formatMoney(unitPrice(c, 'nonfoil', settings) ?? unitPrice(c, 'foil', settings), settings.currency)}</span>
                  <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${q ? 'bg-ok/15 text-ok' : 'bg-raised text-muted'}`}>{q ? `✓ ×${q}` : 'missing'}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Collector numbers in set order: 1, 2, 10, 10a, 100, then ones with prefixes. */
function collectorOrder(a: string, b: string): number {
  const na = parseInt(a.replace(/^\D+/, ''), 10);
  const nb = parseInt(b.replace(/^\D+/, ''), 10);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true });
}

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useMeta, useOnline, useSessionState } from '../../db/hooks';
import { PageHeader } from '../../components/EmptyState';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { useToast } from '../../components/Toast';
import { formatDate, formatMoney, timeAgo, usdPrice } from '../../lib/format';
import { binderAdvice } from '../../prices/hold';
import { priceChanges, type PriceChange } from '../../prices/changes';
import { trendChanges, trendDate, usePriceTrends, type TrendChange } from '../../prices/trends';
import { Sparkline } from '../../components/Sparkline';
import { CollectionValue } from './CollectionValue';
import { PRICES_UPDATED_KEY, describeUpdate, runPriceUpdate } from '../../prices/update';
import { locationPath } from '../search/ResultViews';
import type { Currency } from '../../db/types';

type Period = 'last' | '7' | '30' | 'all';
type Source = 'tcg' | 'saved';
type TrendPeriod = '1' | '3' | '7' | '14' | '30';
const TREND_PERIODS: [TrendPeriod, string][] = [
  ['1', '1 day'],
  ['3', '3 days'],
  ['7', '7 days'],
  ['14', '14 days'],
  ['30', '30 days'],
];
type Direction = 'up' | 'down';
type SortBy = 'each' | 'pct' | 'total';

const DAY = 24 * 60 * 60 * 1000;
const PERIODS: [Period, string][] = [
  ['last', 'Last update'],
  ['7', '7 days'],
  ['30', '30 days'],
  ['all', 'All time'],
];

function cutoffFor(p: Period, now: number): number {
  if (p === 'last') return Infinity;
  if (p === 'all') return -Infinity;
  return now - Number(p) * DAY;
}

function signed(n: number, currency: Currency): string {
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatMoney(Math.abs(n), currency)}`;
}

function pctLabel(p: number): string {
  if (!Number.isFinite(p)) return 'new';
  return `${p > 0 ? '+' : ''}${Math.round(p * 100)}%`;
}

function ChangeRow({ c, currency, threshold }: { c: PriceChange | TrendChange; currency: Currency; threshold: number }) {
  const up = c.change > 0;
  const usd = usdPrice(c.card, c.finish) ?? 0;
  const outside = c.items.filter((i) => i.entry.locationType === 'bag' || i.entry.locationType === 'inbox');
  const inBinder = c.items.filter((i) => i.entry.locationType === 'binder');
  const advice = threshold > 0 && usd > threshold && outside.length ? 'Binder it' : threshold > 0 && usd <= threshold && inBinder.length ? 'Can leave the Binder' : '';
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <Link to={`/card/${c.card.id}`} className="w-10 shrink-0" aria-label={`Open ${c.name}`}>
        <CardImage card={c.card} name={c.name} />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <Link to={`/card/${c.card.id}`} className="truncate font-medium hover:underline">
            {c.name}
          </Link>
          <FoilMark finish={c.finish} />
        </div>
        <div className="truncate text-xs text-muted">
          {c.card.set.toUpperCase()} #{c.card.collector_number} · ×{c.quantity}
          {advice && <span className={advice === 'Binder it' ? 'font-semibold text-warn' : 'font-semibold text-accent'}> · {advice}</span>}
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          {c.items.slice(0, 3).map((i) =>
            i.entry.locationType === 'bag' ? (
              <BagLabel key={i.entry.id} size="sm" label={i.locationLabel} to={locationPath(i)} />
            ) : (
              <LocationChip key={i.entry.id} label={i.locationLabel} to={locationPath(i)} />
            ),
          )}
          {c.items.length > 3 && <span className="text-xs text-muted">+{c.items.length - 3}</span>}
        </div>
      </div>
      {'series' in c && <Sparkline values={c.series} className="hidden shrink-0 min-[380px]:block" label={`${c.name}: ${formatMoney(c.then, currency)} to ${formatMoney(c.now, currency)}`} />}
      <div className="shrink-0 text-right" title={`${formatMoney(c.then, currency)} on ${formatDate(c.thenAt)}`}>
        <div className={`font-semibold tabular-nums ${up ? 'text-ok' : 'text-danger'}`}>
          {signed(c.change, currency)} <span className="text-xs">({pctLabel(c.pct)})</span>
        </div>
        <div className="text-xs tabular-nums text-muted">
          {formatMoney(c.then, currency)} → {formatMoney(c.now, currency)}
        </div>
        {c.quantity > 1 && <div className="text-xs tabular-nums text-muted">{signed(c.change * c.quantity, currency)} total</div>}
      </div>
    </li>
  );
}

export default function PricesScreen() {
  const { index, settings, entries } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const updatedAt = useMeta<number>(PRICES_UPDATED_KEY, 0);
  const [period, setPeriod] = useSessionState<Period>('prices.period', '7');
  const [direction, setDirection] = useSessionState<Direction>('prices.direction', 'up');
  const [sortBy, setSortBy] = useSessionState<SortBy>('prices.sort', 'each');
  const [minChange, setMinChange] = useSessionState('prices.min', 0.25);
  const [source, setSource] = useSessionState<Source>('prices.source', 'tcg');
  const [trendPeriod, setTrendPeriod] = useSessionState<TrendPeriod>('prices.trendPeriod', '3');
  const trends = usePriceTrends();
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const currency = settings.currency;
  const threshold = settings.binderThreshold;

  const owned = useMemo(() => index.items.filter((i) => i.entry.locationType !== 'out'), [index]);
  const changes = useMemo<(PriceChange | TrendChange)[]>(
    () => (source === 'tcg' ? trendChanges(owned, trends.data, settings, Number(trendPeriod)) : priceChanges(owned, settings, cutoffFor(period, Date.now()))),
    [owned, settings, period, source, trendPeriod, trends.data],
  );
  const hasHistory = useMemo(() => owned.some((i) => i.card?.priceHistory?.length), [owned]);

  const totals = useMemo(() => {
    let up = 0;
    let down = 0;
    let since = Infinity;
    for (const c of changes) {
      if (c.change > 0) up += c.change * c.quantity;
      else down += c.change * c.quantity;
      since = Math.min(since, c.thenAt);
    }
    return { up, down, net: up + down, since };
  }, [changes]);

  const shown = useMemo(() => {
    const list = changes.filter((c) => (direction === 'up' ? c.change > 0 : c.change < 0) && Math.abs(c.change) >= minChange);
    const key = (c: PriceChange | TrendChange) => (sortBy === 'pct' ? (Number.isFinite(c.pct) ? Math.abs(c.pct) : 1e9) : sortBy === 'total' ? Math.abs(c.change * c.quantity) : Math.abs(c.change));
    return list.sort((a, b) => key(b) - key(a)).slice(0, 300);
  }, [changes, direction, minChange, sortBy]);
  const upCount = changes.filter((c) => c.change > 0 && c.change >= minChange).length;
  const downCount = changes.filter((c) => c.change < 0 && -c.change >= minChange).length;

  const advice = useMemo(() => binderAdvice(index.items, threshold, settings.binderHoldDays, trends.data), [index, threshold, settings.binderHoldDays, trends.data]);
  const toBinder = advice.toBinder;
  const outOfBinder = advice.outOfBinder;
  const holdNote = (n: number, what: string) => (n ? ` · ${n} more ${what} less than ${settings.binderHoldDays} day${settings.binderHoldDays === 1 ? '' : 's'} ago, waiting to see if it lasts` : '');
  const copies = (items: { entry: { quantity: number } }[]) => items.reduce((s, i) => s + i.entry.quantity, 0);

  const updateNow = async () => {
    setBusy({ done: 0, total: 0 });
    try {
      const r = await runPriceUpdate((done, total) => setBusy({ done, total }));
      const notes = describeUpdate(r, threshold);
      toast.show({ message: r.updated ? `Updated prices for ${r.updated} cards.${notes.length ? ' ' + notes.map((n) => n.message).join(' ') : ''}` : 'Prices are already up to date (Scryfall updates them once a day).', tone: 'success' });
    } catch (e) {
      toast.show({ message: `Price update failed: ${(e as Error).message}`, tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader title="Price changes">
        <button className="btn btn-sm" disabled={!!busy || !online || !entries.length} onClick={updateNow}>
          {busy ? <Spinner /> : <Icon name="flip" size={16} />} Update now
        </button>
      </PageHeader>
      <p className="mb-3 text-sm text-muted">
        TCGplayer market prices from Scryfall, updated once a day while the app is open{settings.autoUpdatePrices ? '' : ' (daily updates are off in Settings)'}. Last update: {timeAgo(updatedAt)}.
      </p>
      {busy && busy.total > 0 && (
        <div className="mb-3">
          <ProgressBar value={busy.done} max={busy.total} label="Updating prices" />
        </div>
      )}

      <CollectionValue className="mb-4" />

      {threshold > 0 && (
        <section className="card mb-4 divide-y divide-line">
          <Link to="/binder?tab=pull" className="flex min-h-[56px] items-center gap-3 px-3 py-2 hover:bg-raised">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${toBinder.length ? 'bg-warn/15 text-warn' : 'bg-raised text-muted'}`}>
              <Icon name="layers" size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{toBinder.length ? `Put ${copies(toBinder)} card${copies(toBinder) === 1 ? '' : 's'} in the Binder` : 'Nothing to put in the Binder'}</span>
              <span className="block text-xs text-muted">
                {toBinder.length ? `Over $${threshold.toFixed(2)} for ${settings.binderHoldDays}+ days and still in bags: ${toBinder.slice(0, 3).map((i) => i.name).join(', ')}${toBinder.length > 3 ? '…' : ''}` : advice.toBinderWaiting.length ? 'No card has held its price long enough yet.' : `Every card over $${threshold.toFixed(2)} is in the Binder.`}
                {holdNote(copies(advice.toBinderWaiting), 'went over')}
              </span>
            </span>
            <Icon name="next" className="text-muted" />
          </Link>
          <Link to="/binder?tab=binder" className="flex min-h-[56px] items-center gap-3 px-3 py-2 hover:bg-raised">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${outOfBinder.length ? 'bg-accent/15 text-accent' : 'bg-raised text-muted'}`}>
              <Icon name="undo" size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{outOfBinder.length ? `Take ${copies(outOfBinder)} card${copies(outOfBinder) === 1 ? '' : 's'} out of the Binder` : 'Nothing to take out of the Binder'}</span>
              <span className="block text-xs text-muted">
                {outOfBinder.length ? `$${threshold.toFixed(2)} or less for ${settings.binderHoldDays}+ days: ${outOfBinder.slice(0, 3).map((i) => i.name).join(', ')}${outOfBinder.length > 3 ? '…' : ''}` : advice.outOfBinderWaiting.length ? 'No Binder card has stayed down long enough yet.' : `Every Binder card is still worth over $${threshold.toFixed(2)}.`}
                {holdNote(copies(advice.outOfBinderWaiting), 'dropped')}
              </span>
            </span>
            <Icon name="next" className="text-muted" />
          </Link>
        </section>
      )}

      <div className="mb-3 flex gap-1" role="tablist" aria-label="Price data">
        <button role="tab" aria-selected={source === 'tcg'} className={`btn btn-sm flex-1 ${source === 'tcg' ? 'btn-primary' : ''}`} onClick={() => setSource('tcg')}>
          <Icon name="trend" size={16} /> TCGplayer trend
        </button>
        <button role="tab" aria-selected={source === 'saved'} className={`btn btn-sm flex-1 ${source === 'saved' ? 'btn-primary' : ''}`} onClick={() => setSource('saved')}>
          <Icon name="history" size={16} /> Saved on this device
        </button>
      </div>

      <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Compare with">
        {source === 'tcg'
          ? TREND_PERIODS.map(([p, label]) => (
              <button key={p} className="chip shrink-0" aria-pressed={trendPeriod === p} onClick={() => setTrendPeriod(p)}>
                {label}
              </button>
            ))
          : PERIODS.map(([p, label]) => (
              <button key={p} className="chip shrink-0" aria-pressed={period === p} onClick={() => setPeriod(p)}>
                {label}
              </button>
            ))}
      </div>

      {source === 'tcg' && !trends.data ? (
        <div className="card p-4 text-sm text-muted">
          {trends.loading ? (
            <span className="flex items-center gap-2">
              <Spinner /> Loading TCGplayer price trends…
            </span>
          ) : (
            <>
              <p className="font-medium text-ink">Price trends aren't available right now.</p>
              <p className="mt-1">{online ? 'They are published with the app once a day; try again later.' : "You're offline and they haven't been downloaded on this device yet."} Meanwhile, “Saved on this device” compares the prices Bagkeeper has saved.</p>
            </>
          )}
        </div>
      ) : source === 'saved' && !hasHistory ? (
        <div className="card p-4 text-sm text-muted">
          <p className="font-medium text-ink">No price history yet.</p>
          <p className="mt-1">
            Bagkeeper keeps each day's prices on this device when it updates them. The first update compares today's prices with the ones saved when your cards were added, and changes show up here after that.
          </p>
        </div>
      ) : (
        <>
          <div className="card mb-3 grid grid-cols-3 divide-x divide-line text-center">
            <div className="p-3">
              <div className="text-xs text-muted">Went up</div>
              <div className="font-bold tabular-nums text-ok">{signed(totals.up, currency)}</div>
            </div>
            <div className="p-3">
              <div className="text-xs text-muted">Went down</div>
              <div className="font-bold tabular-nums text-danger">{signed(totals.down, currency)}</div>
            </div>
            <div className="p-3">
              <div className="text-xs text-muted">Net</div>
              <div className={`font-bold tabular-nums ${totals.net >= 0 ? 'text-ok' : 'text-danger'}`}>{signed(totals.net, currency)}</div>
            </div>
          </div>
          {source === 'tcg' && trends.data ? (
            <p className="-mt-1 mb-3 text-xs text-muted">
              Daily TCGplayer prices (published by MTGJSON), {formatDate(trendDate(trends.data, Math.max(0, trends.data.days - 1 - Number(trendPeriod))).getTime())} → {formatDate(trendDate(trends.data, trends.data.days - 1).getTime())}. Cards whose printing was worth under {formatMoney(trends.data.minUsd, 'USD')} all month aren't tracked.
            </p>
          ) : (
            Number.isFinite(totals.since) && <p className="-mt-1 mb-3 text-xs text-muted">Compared with prices from {formatDate(totals.since)} or later (the oldest saved for each card in this period).</p>
          )}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="flex gap-1" role="tablist">
              <button role="tab" aria-selected={direction === 'up'} className={`btn btn-sm ${direction === 'up' ? 'btn-primary' : ''}`} onClick={() => setDirection('up')}>
                Up ({upCount})
              </button>
              <button role="tab" aria-selected={direction === 'down'} className={`btn btn-sm ${direction === 'down' ? 'btn-primary' : ''}`} onClick={() => setDirection('down')}>
                Down ({downCount})
              </button>
            </div>
            <span className="flex-1" />
            <select className="select h-9 min-h-[36px] py-0 text-sm" aria-label="Smallest change" value={minChange} onChange={(e) => setMinChange(Number(e.target.value))}>
              <option value={0.01}>Any change</option>
              <option value={0.25}>{formatMoney(0.25, currency)} or more</option>
              <option value={1}>{formatMoney(1, currency)} or more</option>
              <option value={5}>{formatMoney(5, currency)} or more</option>
            </select>
            <select className="select h-9 min-h-[36px] py-0 text-sm" aria-label="Sort by" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)}>
              <option value="each">Biggest change per card</option>
              <option value="pct">Biggest % change</option>
              <option value="total">Biggest change × copies</option>
            </select>
          </div>

          {shown.length ? (
            <ul className="card divide-y divide-line">
              {shown.map((c) => (
                <ChangeRow key={c.key} c={c} currency={currency} threshold={threshold} />
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-muted">No cards went {direction} by that much in this period.</p>
          )}
        </>
      )}
    </div>
  );
}

import type { CachedCard, Finish, Settings } from '../../db/types';
import { Sparkline } from '../../components/Sparkline';
import { FINISH_LABEL, formatDate, formatMoney } from '../../lib/format';
import { trendDate, trendSeries, usePriceTrends } from '../../prices/trends';

function Change({ from, to, label, currency }: { from: number | null; to: number | null; label: string; currency: Settings['currency'] }) {
  if (from == null || to == null) return null;
  const d = Math.round((to - from) * 100) / 100;
  const pct = from > 0 ? Math.round((d / from) * 100) : 0;
  const tone = d > 0 ? 'text-ok' : d < 0 ? 'text-danger' : 'text-muted';
  return (
    <span className="whitespace-nowrap">
      {label}{' '}
      <b className={`tabular-nums ${tone}`}>
        {d > 0 ? '+' : d < 0 ? '−' : '±'}
        {formatMoney(Math.abs(d), currency)} ({pct > 0 ? '+' : ''}
        {pct}%)
      </b>
    </span>
  );
}

/** The card's TCGplayer price over the last month, per finish, as a small graph with 3/7/30-day changes. */
export function PriceTrend({ card, settings }: { card: CachedCard; settings: Settings }) {
  const { data } = usePriceTrends();
  if (!data) return null;
  // Shown in USD: the published prices are TCGplayer's (CAD adds the multiplier).
  const currency = settings.currency === 'CAD' ? 'CAD' : 'USD';
  const factor = currency === 'CAD' ? settings.cadMultiplier : 1;
  const rows = (['nonfoil', 'foil', 'etched'] as Finish[])
    .map((finish) => ({ finish, series: trendSeries(data, card.id, finish)?.map((v) => (v == null ? null : v * factor)) }))
    .filter((r): r is { finish: Finish; series: (number | null)[] } => Boolean(r.series));
  if (!rows.length) return null;
  const last = data.days - 1;
  const at = (s: (number | null)[], back: number) => s[Math.max(0, last - back)];
  return (
    <section className="card mb-4 p-3" aria-label="Price trend">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">TCGplayer price, last {last} days</h3>
        <span className="text-xs text-muted">
          {formatDate(trendDate(data, 0).getTime())} – {formatDate(trendDate(data, last).getTime())}
        </span>
      </div>
      <ul className="flex flex-col gap-3">
        {rows.map(({ finish, series }) => {
          const known = series.filter((v): v is number => v != null);
          return (
            <li key={finish} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="w-16 shrink-0 text-sm">
                <div className="font-medium">{FINISH_LABEL[finish]}</div>
                <div className="tabular-nums">{formatMoney(series[last], currency)}</div>
              </div>
              <Sparkline values={series} width={180} height={44} className="shrink-0" label={`${FINISH_LABEL[finish]} price over the last ${last} days`} />
              <div className="flex min-w-0 flex-1 flex-col text-xs text-muted">
                <Change from={at(series, 3)} to={series[last]} label="3 days" currency={currency} />
                <Change from={at(series, 7)} to={series[last]} label="7 days" currency={currency} />
                <Change from={at(series, last)} to={series[last]} label={`${last} days`} currency={currency} />
                <span>
                  Range {formatMoney(Math.min(...known), currency)}–{formatMoney(Math.max(...known), currency)}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

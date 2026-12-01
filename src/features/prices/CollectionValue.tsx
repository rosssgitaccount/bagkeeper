import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useCollection, useSessionState } from '../../db/hooks';
import { formatMoney } from '../../lib/format';
import { collectionValueSeries, usePriceTrends, type ValuePoint } from '../../prices/trends';
import type { Currency } from '../../db/types';

const RANGES = [7, 14, 30] as const;
type Range = (typeof RANGES)[number];

function shortDate(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Rounded axis steps: 1, 2, 2.5 or 5 × a power of ten. */
function niceTicks(min: number, max: number, count = 4): number[] {
  if (max <= min) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v);
  return out;
}

function axisMoney(n: number, currency: Currency): string {
  const sym = currency === 'EUR' ? '€' : currency === 'CAD' ? 'CA$' : '$';
  if (Math.abs(n) >= 1000) return `${sym}${(n / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k`;
  return `${sym}${Math.round(n)}`;
}

/** The value line: one series, so no legend; crosshair + tooltip on hover, touch or arrow keys. */
function ValueChart({ points, currency }: { points: ValuePoint[]; currency: Currency }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(240, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = 180;
  const pad = { top: 12, right: 12, bottom: 24, left: 52 };
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  // Leave some room above and below so a flat month doesn't look like a cliff.
  const span = Math.max(hi - lo, hi * 0.02, 1);
  const yMin = Math.max(0, lo - span * 0.15);
  const yMax = hi + span * 0.15;
  const ticks = niceTicks(yMin, yMax, 3).filter((t) => t >= yMin && t <= yMax);
  const t0 = points[0].at;
  const t1 = points[points.length - 1].at;
  const x = (at: number) => pad.left + ((at - t0) / Math.max(1, t1 - t0)) * (width - pad.left - pad.right);
  const y = (v: number) => pad.top + (1 - (v - yMin) / Math.max(1e-9, yMax - yMin)) * (height - pad.top - pad.bottom);
  const line = points.map((p, k) => `${k ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const area = `${line}L${x(t1).toFixed(1)},${y(yMin).toFixed(1)}L${x(t0).toFixed(1)},${y(yMin).toFixed(1)}Z`;
  const xLabels = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((k, i, a) => a.indexOf(k) === i);

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * width;
    let best = 0;
    for (let k = 1; k < points.length; k++) if (Math.abs(x(points[k].at) - px) < Math.abs(x(points[best].at) - px)) best = k;
    setHover(best);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setHover((h) => Math.max(0, Math.min(points.length - 1, (h ?? points.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1))));
  };
  const h = hover != null ? points[hover] : null;
  const first = points[0].value;

  return (
    <div ref={wrap} className="relative">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-accent"
        role="img"
        tabIndex={0}
        aria-label={`Collection value from ${shortDate(t0)} to ${shortDate(t1)}: ${formatMoney(first, currency)} to ${formatMoney(points[points.length - 1].value, currency)}. Use the left and right arrow keys to read each day.`}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        <defs>
          <linearGradient id="value-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.18" />
            <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="rgb(var(--line))" strokeOpacity="0.6" strokeDasharray="2 4" />
            <text x={pad.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-[rgb(var(--muted))] text-[11px] tabular-nums">
              {axisMoney(t, currency)}
            </text>
          </g>
        ))}
        {xLabels.map((k) => (
          <text key={k} x={x(points[k].at)} y={height - 6} textAnchor={k === 0 ? 'start' : k === points.length - 1 ? 'end' : 'middle'} className="fill-[rgb(var(--muted))] text-[11px]">
            {k === points.length - 1 && points[k].at > Date.now() - 36e5 ? 'Today' : shortDate(points[k].at)}
          </text>
        ))}
        <path d={area} fill="url(#value-fill)" />
        <path d={line} fill="none" stroke="rgb(var(--accent))" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {h && (
          <g pointerEvents="none">
            <line x1={x(h.at)} x2={x(h.at)} y1={pad.top} y2={height - pad.bottom} stroke="rgb(var(--muted))" strokeOpacity="0.7" />
            <circle cx={x(h.at)} cy={y(h.value)} r={5} fill="rgb(var(--accent))" stroke="rgb(var(--surface))" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(0, x(h.at) - 70), width - 150), width: 140 }}
          role="status"
        >
          <div className="text-muted">{points.indexOf(h) === points.length - 1 && h.at > Date.now() - 36e5 ? 'Today' : shortDate(h.at)}</div>
          <div className="font-semibold tabular-nums text-ink">{formatMoney(h.value, currency)}</div>
          <div className="tabular-nums text-muted">
            {h.value - first >= 0 ? '+' : '−'}
            {formatMoney(Math.abs(h.value - first), currency)} since {shortDate(t0)}
          </div>
        </div>
      )}
    </div>
  );
}

/** Total value of the collection over the last 7, 14 or 30 days (TCGplayer daily prices). */
export function CollectionValue({ className = '' }: { className?: string }) {
  const { index, settings } = useCollection();
  const trends = usePriceTrends();
  const [range, setRange] = useSessionState<Range>('value.range', 30);
  const all = useMemo(() => collectionValueSeries(index.items, trends.data, settings), [index, trends.data, settings]);
  if (!trends.data || all.length < 2) return null;
  // The last `range` days, plus the today point when there is one.
  const fileDays = trends.data.days;
  const extra = all.length - fileDays;
  const points = all.slice(Math.max(0, fileDays - 1 - range));
  const now = points[points.length - 1].value;
  const then = points[0].value;
  const change = Math.round((now - then) * 100) / 100;
  const pct = then > 0 ? (change / then) * 100 : 0;
  return (
    <section className={`card p-3 ${className}`} aria-label="Collection value">
      <div className="mb-2 flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-xs text-muted">Collection value</h2>
          <div className="text-2xl font-bold tabular-nums">{formatMoney(now, settings.currency)}</div>
          <div className="text-sm tabular-nums">
            <span className={change > 0 ? 'font-semibold text-ok' : change < 0 ? 'font-semibold text-danger' : 'text-muted'}>
              {change > 0 ? '▲ +' : change < 0 ? '▼ −' : '± '}
              {formatMoney(Math.abs(change), settings.currency)} ({pct > 0 ? '+' : ''}
              {pct.toFixed(1)}%)
            </span>{' '}
            <span className="text-muted">in {range} days</span>
          </div>
        </div>
        <div className="flex gap-1" role="group" aria-label="Period">
          {RANGES.map((r) => (
            <button key={r} className="chip" aria-pressed={range === r} onClick={() => setRange(r)}>
              {r}d
            </button>
          ))}
        </div>
      </div>
      <ValueChart points={points} currency={settings.currency} />
      <p className="mt-1 text-xs text-muted">
        The cards you own now, at each day's TCGplayer price{extra > 0 ? '; the last point is today’s price' : ''}. Cards added or removed don't move the line, only prices do.
      </p>
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer text-muted">Show as a table</summary>
        <table className="mt-1 w-full tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-0.5 font-medium">Day</th>
              <th className="py-0.5 text-right font-medium">Value</th>
            </tr>
          </thead>
          <tbody>
            {[...points].reverse().map((p) => (
              <tr key={p.at} className="border-t border-line/50">
                <td className="py-0.5">{shortDate(p.at)}</td>
                <td className="py-0.5 text-right">{formatMoney(p.value, settings.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

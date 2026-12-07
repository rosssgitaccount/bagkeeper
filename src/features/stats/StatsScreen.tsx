import { useMemo } from 'react';
import { CollectionValue } from '../prices/CollectionValue';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useCollection } from '../../db/hooks';
import { db } from '../../db/db';
import { PageHeader } from '../../components/EmptyState';
import { formatDateTime, formatMoney, unitPrice, plural } from '../../lib/format';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { HealthCard } from '../storage/HealthCard';
import { ColorDot } from '../../components/ManaCost';
import { freeSpace, compareSlots } from '../../storage/model';
import { updateSettings } from '../../db/repo';
import type { Currency } from '../../db/types';
import { TYPE_FILTERS } from '../../search/engine';

function Bars({ rows, total }: { rows: { key: string; label: React.ReactNode; value: number }[]; total: number }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[7.5rem_1fr_3.5rem] items-center gap-2 text-sm">
          <span className="flex items-center gap-1.5 truncate">{r.label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-line/60">
            <span className="block h-full rounded-full bg-accent" style={{ width: `${total ? (r.value / total) * 100 : 0}%` }} />
          </span>
          <span className="text-right tabular-nums text-muted">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

const COLOR_ROWS = [
  { key: 'W', label: 'White' },
  { key: 'U', label: 'Blue' },
  { key: 'B', label: 'Black' },
  { key: 'R', label: 'Red' },
  { key: 'G', label: 'Green' },
  { key: 'M', label: 'Multicolor' },
  { key: 'C', label: 'Colorless' },
];

export default function StatsScreen() {
  const { index, settings, slots, labelOf } = useCollection();
  const imports = useLiveQuery(() => db.importBatches.orderBy('date').reverse().limit(6).toArray(), []) ?? [];
  const stats = useMemo(() => {
    let total = 0;
    let value = 0;
    const unique = new Set<string>();
    const colors: Record<string, number> = {};
    const types: Record<string, number> = {};
    const rarities: Record<string, number> = {};
    const valuable: { name: string; id?: string; price: number; label: string; type: string; qty: number }[] = [];
    for (const item of index.items) {
      const q = item.entry.quantity;
      total += q;
      unique.add(item.groupKey);
      const p = unitPrice(item.card, item.entry.finish, settings) ?? 0;
      value += p * q;
      const c = item.card?.colors ?? [];
      const ck = c.length === 0 ? 'C' : c.length > 1 ? 'M' : c[0];
      colors[ck] = (colors[ck] ?? 0) + q;
      const tl = (item.card?.type_line ?? '').toLowerCase();
      for (const t of TYPE_FILTERS) if (tl.includes(t)) types[t] = (types[t] ?? 0) + q;
      const r = item.card?.rarity ?? 'unknown';
      rarities[r] = (rarities[r] ?? 0) + q;
      if (p > 0) valuable.push({ name: item.name, id: item.card?.id, price: p, label: item.locationLabel, type: item.entry.locationType, qty: q });
    }
    valuable.sort((a, b) => b.price - a.price);
    return { total, value, unique: unique.size, colors, types, rarities, top: valuable.slice(0, 20) };
  }, [index, settings]);

  const openWithSpace = useMemo(() => slots.filter((s) => s.status === 'open' && freeSpace(s) > 0).sort(compareSlots), [slots]);

  return (
    <div>
      <PageHeader title="Insights">
        <select className="select" aria-label="Currency" value={settings.currency} onChange={(e) => updateSettings({ currency: e.target.value as Currency })}>
          <option value="USD">USD</option>
          <option value="EUR">EUR</option>
          <option value="CAD">CAD (est.)</option>
        </select>
      </PageHeader>
      <div className="mb-4 grid grid-cols-3 gap-2">
        {[
          ['Total cards', stats.total.toLocaleString()],
          ['Unique cards', stats.unique.toLocaleString()],
          ['Est. value', formatMoney(stats.value, settings.currency)],
        ].map(([k, v]) => (
          <div key={k} className="card p-3">
            <div className="text-xs text-muted">{k}</div>
            <div className="text-lg font-bold tabular-nums sm:text-2xl">{v}</div>
          </div>
        ))}
      </div>
      <CollectionValue className="mb-4" />
      {settings.currency === 'CAD' && <p className="-mt-2 mb-3 text-xs text-muted">CAD is an estimate: USD × {settings.cadMultiplier} (change in Settings).</p>}
      <div className="mb-4">
        <HealthCard />
      </div>
      <div className="mb-4 grid gap-3 md:grid-cols-3">
        <section className="card p-3">
          <h2 className="section-title mb-2">By color</h2>
          <Bars total={stats.total} rows={COLOR_ROWS.map((c) => ({ key: c.key, label: <><ColorDot color={c.key} /> {c.label}</>, value: stats.colors[c.key] ?? 0 }))} />
        </section>
        <section className="card p-3">
          <h2 className="section-title mb-2">By type</h2>
          <Bars total={stats.total} rows={TYPE_FILTERS.map((t) => ({ key: t, label: t[0].toUpperCase() + t.slice(1), value: stats.types[t] ?? 0 }))} />
        </section>
        <section className="card p-3">
          <h2 className="section-title mb-2">By rarity</h2>
          <Bars total={stats.total} rows={['common', 'uncommon', 'rare', 'mythic', 'special'].map((r) => ({ key: r, label: r[0].toUpperCase() + r.slice(1), value: stats.rarities[r] ?? 0 }))} />
        </section>
      </div>
      <section className="card mb-4 p-3">
        <h2 className="section-title mb-2">Top 20 most valuable</h2>
        {stats.top.length === 0 ? (
          <p className="text-sm text-muted">No prices yet.</p>
        ) : (
          <ol className="flex flex-col divide-y divide-line">
            {stats.top.map((t, i) => (
              <li key={i} className="flex items-center gap-2 py-1.5 text-sm">
                <span className="w-6 text-right text-muted">{i + 1}</span>
                <Link to={t.id ? `/card/${t.id}` : '#'} className="min-w-0 flex-1 truncate hover:underline">
                  {t.name} {t.qty > 1 && <span className="text-muted">×{t.qty}</span>}
                </Link>
                {t.type === 'bag' ? <BagLabel label={t.label} size="sm" to={`/bag/${encodeURIComponent(t.label)}`} /> : <LocationChip label={t.label} />}
                <span className="w-20 text-right font-semibold tabular-nums">{formatMoney(t.price, settings.currency)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <div className="grid gap-3 md:grid-cols-2">
        <section className="card p-3">
          <h2 className="section-title mb-2">Open bags with space · {openWithSpace.length}</h2>
          <div className="flex flex-wrap gap-2">
            {openWithSpace.slice(0, 40).map((s) => (
              <Link key={s.id} to={`/bag/${encodeURIComponent(labelOf(s.id))}`} className="inline-flex items-center gap-1 text-xs">
                <span className="label-tag">{labelOf(s.id)}</span>
                <span className="text-muted">{freeSpace(s)} free</span>
              </Link>
            ))}
          </div>
        </section>
        <section className="card p-3">
          <h2 className="section-title mb-2">Recent imports</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {imports.map((b) => (
              <li key={b.id} className={`flex justify-between ${b.undone ? 'text-muted line-through' : ''}`}>
                <span>
                  {plural(b.counts.cards, 'card')} · {b.source}
                </span>
                <span className="text-muted">{formatDateTime(b.date)}</span>
              </li>
            ))}
            {!imports.length && <li className="text-muted">None yet</li>}
          </ul>
          <Link to="/import/history" className="mt-2 inline-block text-sm underline">
            Import history
          </Link>
        </section>
      </div>
    </div>
  );
}

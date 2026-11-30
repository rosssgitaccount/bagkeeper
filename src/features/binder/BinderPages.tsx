import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { updateSettings } from '../../db/repo';
import type { BinderSort, Settings } from '../../db/types';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { formatMoney, unitPrice, usdPrice } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import type { SearchItem } from '../../search/matcher';
import { BINDER_SORTS, layoutBinder, type Pocket } from '../../storage/binderPages';

const PRESETS: [number, number, string][] = [
  [2, 2, '4-pocket (2 × 2)'],
  [3, 3, '9-pocket (3 × 3)'],
  [4, 3, '12-pocket (4 × 3)'],
  [4, 4, '16-pocket (4 × 4)'],
  [5, 4, '20-pocket (5 × 4)'],
];

function useWide(): boolean {
  const query = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function PocketView({ pocket, cols, matched, dim, flagged }: { pocket?: Pocket; cols: number; matched: boolean; dim: boolean; flagged: boolean }) {
  if (!pocket) return <div className="aspect-[488/680] rounded-[4.75%] border border-dashed border-line/80 bg-surface/40" aria-label="Empty pocket" />;
  const i = pocket.item;
  const ring = matched ? 'ring-4 ring-accent' : flagged ? 'ring-2 ring-warn' : '';
  return (
    <Link
      to={i.card ? `/card/${i.card.id}` : '#'}
      className={`relative block rounded-[4.75%] transition-opacity ${ring} ${dim ? 'opacity-30' : ''}`}
      title={`${i.name}${pocket.quantity > 1 ? ` ×${pocket.quantity}` : ''} · ${i.card?.set.toUpperCase()} #${i.card?.collector_number}${flagged ? ' · could leave the Binder' : ''}`}
    >
      <CardImage card={i.card} name={i.name} size={cols <= 3 ? 'normal' : 'small'} />
      <span className="absolute left-1 top-1 flex gap-0.5">
        <FoilMark finish={i.entry.finish} />
      </span>
      {pocket.quantity > 1 && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{pocket.quantity}</span>}
    </Link>
  );
}

function Page({ number, pockets, sections, settings, query, flaggedIds }: { number: number; pockets: (Pocket | undefined)[]; sections: string[]; settings: Settings; query: string; flaggedIds: Set<string> }) {
  const value = pockets.reduce((s, p) => s + (p ? (unitPrice(p.item.card, p.item.entry.finish, settings) ?? 0) * p.quantity : 0), 0);
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1.5 flex items-baseline justify-between text-xs text-muted">
        <span className="min-w-0 truncate">
          <span className="font-semibold text-ink">Page {number}</span>
          {sections.filter(Boolean).length > 0 && <span> · {sections.filter(Boolean).join(', ')}</span>}
        </span>
        <span className="tabular-nums">{formatMoney(value, settings.currency)}</span>
      </div>
      <div className="grid gap-1.5 rounded-xl border border-line bg-raised/60 p-2" style={{ gridTemplateColumns: `repeat(${settings.binderCols}, minmax(0, 1fr))` }}>
        {pockets.map((p, k) => {
          const matched = Boolean(query && p && normalizeName(p.item.name).includes(query));
          return <PocketView key={k} pocket={p} cols={settings.binderCols} matched={matched} dim={Boolean(query) && !matched} flagged={Boolean(p && flaggedIds.has(p.item.entry.id))} />;
        })}
      </div>
    </div>
  );
}

export function BinderPages({ items }: { items: SearchItem[] }) {
  const { settings } = useCollection();
  const wide = useWide();
  const [page, setPage] = useSessionState('binder.page', 1);
  const [find, setFind] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const per = settings.binderCols * settings.binderRows;
  const pages = useMemo(() => layoutBinder(items, settings), [items, settings]);
  const pageCount = Math.max(1, pages.length);
  const capacityPages = settings.binderSheets > 0 ? settings.binderSheets * 2 : 0;
  const pocketsUsed = pages.reduce((s, p) => s + p.pockets.length, 0);
  // First page of each section, for jumping straight to a color / type.
  const sectionStarts = useMemo(() => {
    const out: { label: string; page: number }[] = [];
    pages.forEach((p, i) => p.sections.forEach((sec) => sec && !out.some((o) => o.label === sec) && out.push({ label: sec, page: i + 1 })));
    return out;
  }, [pages]);
  const sortInfo = BINDER_SORTS.find((x) => x.value === settings.binderSort) ?? BINDER_SORTS[0];
  const query = normalizeName(find);
  const threshold = settings.binderThreshold;
  const flaggedIds = useMemo(() => {
    const out = new Set<string>();
    if (threshold > 0)
      for (const i of items) {
        const p = usdPrice(i.card, i.entry.finish);
        if (p != null && p <= threshold) out.add(i.entry.id);
      }
    return out;
  }, [items, threshold]);

  // Wide screens show the binder open: page 1 alone on the right, then 2–3, 4–5, …
  const spreadOf = (p: number) => Math.floor(p / 2);
  const shownPages = wide ? [spreadOf(page) * 2, spreadOf(page) * 2 + 1].filter((p) => p >= 1 && p <= pageCount) : [Math.min(page, pageCount)];
  const go = (delta: number) => setPage((p) => Math.max(1, Math.min(pageCount, wide ? (spreadOf(p) + delta) * 2 || 1 : p + delta)));
  const atStart = wide ? spreadOf(page) === 0 : page <= 1;
  const atEnd = wide ? spreadOf(page) * 2 + 1 >= pageCount : page >= pageCount;

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount, setPage]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const matches = useMemo(() => {
    if (!query) return [];
    const out: { name: string; page: number; pocket: number; row: number; col: number }[] = [];
    pages.forEach((pk, pi) =>
      pk.pockets.forEach((p, k) => {
        if (p && normalizeName(p.item.name).includes(query)) out.push({ name: p.item.name, page: pi + 1, pocket: k + 1, row: Math.floor(k / settings.binderCols) + 1, col: (k % settings.binderCols) + 1 });
      }),
    );
    return out;
  }, [pages, query, settings.binderCols]);

  const presetKey = `${settings.binderCols}x${settings.binderRows}`;
  const isPreset = PRESETS.some(([c, r]) => `${c}x${r}` === presetKey);
  const [customOpen, setCustomOpen] = useState(false);
  const custom = customOpen || !isPreset;
  const save = (patch: Partial<Settings>) => void updateSettings(patch);

  return (
    <div className="pb-8">
      <div className="card mb-3 p-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="flex-1">
            <b>{pocketsUsed}</b> pocket{pocketsUsed === 1 ? '' : 's'} on <b>{pages.length}</b> page{pages.length === 1 ? '' : 's'} · {per}-pocket pages
            {capacityPages > 0 && (
              <span className={pages.length > capacityPages ? 'font-semibold text-danger' : 'text-muted'}>
                {' '}
                · {pages.length > capacityPages ? `${pages.length - capacityPages} pages more than your binder holds` : `${capacityPages * per - pocketsUsed} pockets free`}
              </span>
            )}
          </span>
          <button className="btn btn-sm" aria-expanded={showSetup} onClick={() => setShowSetup((v) => !v)}>
            <Icon name="settings" size={16} /> Binder setup
          </button>
        </div>
        {showSetup && (
          <div className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Pages
              <select
                className="select"
                value={custom ? 'custom' : presetKey}
                onChange={(e) => {
                  if (e.target.value === 'custom') return setCustomOpen(true);
                  setCustomOpen(false);
                  const [c, r] = e.target.value.split('x').map(Number);
                  save({ binderCols: c, binderRows: r });
                }}
              >
                {PRESETS.map(([c, r, label]) => (
                  <option key={`${c}x${r}`} value={`${c}x${r}`}>
                    {label}
                  </option>
                ))}
                <option value="custom">Custom…</option>
              </select>
            </label>
            {custom && (
              <div className="flex gap-2">
                <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                  Across
                  <input type="number" className="input" min={1} max={8} value={settings.binderCols} onChange={(e) => save({ binderCols: Math.max(1, Math.min(8, Number(e.target.value) || 1)) })} />
                </label>
                <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                  Down
                  <input type="number" className="input" min={1} max={8} value={settings.binderRows} onChange={(e) => save({ binderRows: Math.max(1, Math.min(8, Number(e.target.value) || 1)) })} />
                </label>
              </div>
            )}
            <label className="flex flex-col gap-1 text-sm font-medium">
              Sheets in the binder (front and back)
              <input type="number" className="input" min={0} max={500} placeholder="Not set" value={settings.binderSheets || ''} onChange={(e) => save({ binderSheets: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Sort
              <select className="select" value={settings.binderSort} onChange={(e) => save({ binderSort: e.target.value as BinderSort })}>
                {BINDER_SORTS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <span className="text-xs font-normal text-muted">{sortInfo.hint}</span>
            </label>
            {!['name', 'price', 'added'].includes(settings.binderSort) && (
              <label className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={settings.binderSectionPages} onChange={(e) => save({ binderSectionPages: e.target.checked })} />
                Start each section on a new page (leaves room to add cards without shifting the whole binder)
              </label>
            )}
            <label className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={settings.binderStackCopies} onChange={(e) => save({ binderStackCopies: e.target.checked })} />
              Put all copies of a card in one pocket
            </label>
            <p className="text-xs text-muted sm:col-span-2">
              Pick the order you keep your real binder in and the pages here match it. The recommended color sort is what most collectors use: you can find any card from its color and name. With sections on new pages, a new card only shifts the pockets after it in its own color. “Order added” never shifts anything: each new card takes the next empty pocket.
            </p>
          </div>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input min-w-[10rem] flex-1" placeholder="Find a card in the binder" aria-label="Find a card in the binder" value={find} onChange={(e) => setFind(e.target.value)} />
        <div className="flex items-center gap-1">
          <button className="icon-btn border border-line" aria-label={wide ? 'Previous pages' : 'Previous page'} disabled={atStart} onClick={() => go(-1)}>
            <Icon name="back" />
          </button>
          <select className="select h-11" aria-label="Go to page" value={Math.min(page, pageCount)} onChange={(e) => setPage(Number(e.target.value))}>
            {Array.from({ length: pageCount }, (_, k) => (
              <option key={k} value={k + 1}>
                Page {k + 1}
              </option>
            ))}
          </select>
          <button className="icon-btn border border-line" aria-label={wide ? 'Next pages' : 'Next page'} disabled={atEnd} onClick={() => go(1)}>
            <Icon name="next" />
          </button>
        </div>
      </div>

      {sectionStarts.length > 1 && (
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Go to section">
          {sectionStarts.map((sct) => (
            <button key={sct.label} className="chip shrink-0" aria-pressed={shownPages.some((n) => pages[n - 1]?.sections.includes(sct.label))} onClick={() => setPage(sct.page)}>
              {sct.label} <span className="text-xs text-muted">p.{sct.page}</span>
            </button>
          ))}
        </div>
      )}

      {query && (
        <div className="card mb-3 p-3 text-sm">
          {matches.length ? (
            <ul className="flex flex-col gap-1">
              {matches.slice(0, 12).map((m, k) => (
                <li key={k}>
                  <button className="text-left hover:underline" onClick={() => setPage(m.page)}>
                    <b>{m.name}</b>: page {m.page}, pocket {m.pocket} <span className="text-muted">(row {m.row}, column {m.col})</span>
                  </button>
                </li>
              ))}
              {matches.length > 12 && <li className="text-muted">and {matches.length - 12} more</li>}
            </ul>
          ) : (
            <span className="text-muted">Not in the Binder.</span>
          )}
        </div>
      )}

      {pages.length === 0 ? (
        <p className="card p-4 text-sm text-muted">The Binder is empty.</p>
      ) : (
        <div className="flex gap-4">
          {wide && shownPages.length === 1 && shownPages[0] === 1 && <div className="hidden flex-1 lg:block" aria-hidden />}
          {shownPages.map((n) => (
            <Page key={n} number={n} pockets={Array.from({ length: per }, (_, k) => pages[n - 1]?.pockets[k])} sections={pages[n - 1]?.sections ?? []} settings={settings} query={query} flaggedIds={flaggedIds} />
          ))}
          {wide && shownPages.length === 1 && shownPages[0] !== 1 && <div className="hidden flex-1 lg:block" aria-hidden />}
        </div>
      )}
      {flaggedIds.size > 0 && <p className="mt-3 text-xs text-muted"><span className="inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-warn" /> Orange outline: now worth ${threshold.toFixed(2)} or less, so it could leave the Binder.</p>}
    </div>
  );
}

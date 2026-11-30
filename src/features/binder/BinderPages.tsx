import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import type { BinderDef, Settings } from '../../db/types';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { formatMoney, unitPrice, usdPrice } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import type { SearchItem } from '../../search/matcher';
import { BINDER_SORTS, layoutBinder, planBinder, type Pocket } from '../../storage/binderPages';
import { saveBinder } from '../../storage/binders';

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
      title={`${i.name}${pocket.quantity > 1 ? ` ×${pocket.quantity}` : ''} · ${i.card?.set.toUpperCase()} #${i.card?.collector_number}${flagged ? ' · could leave the binder' : ''}`}
    >
      <CardImage card={i.card} name={i.name} size={cols <= 3 ? 'normal' : 'small'} />
      <span className="absolute left-1 top-1 flex gap-0.5">
        <FoilMark finish={i.entry.finish} />
      </span>
      {pocket.quantity > 1 && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{pocket.quantity}</span>}
    </Link>
  );
}

function Page({ number, pockets, sections, binder, settings, query, flaggedIds }: { number: number; pockets: (Pocket | undefined)[]; sections: string[]; binder: BinderDef; settings: Settings; query: string; flaggedIds: Set<string> }) {
  const value = pockets.reduce((s, p) => s + (p ? (unitPrice(p.item.card, p.item.entry.finish, settings) ?? 0) * p.quantity : 0), 0);
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs text-muted">
        <span className="min-w-0 truncate">
          <span className="font-semibold text-ink">Page {number}</span>
          {sections.filter(Boolean).length > 0 && <span> · {sections.filter(Boolean).join(', ')}</span>}
        </span>
        <span className="tabular-nums">{formatMoney(value, settings.currency)}</span>
      </div>
      <div className="mx-auto grid gap-1.5 rounded-xl border border-line bg-raised/60 p-2" style={{ gridTemplateColumns: `repeat(${binder.cols}, minmax(0, 1fr))`, maxWidth: `${Math.max(binder.cols, 2) * 16}rem` }}>
        {pockets.map((p, k) => {
          const matched = Boolean(query && p && normalizeName(p.item.name).includes(query));
          return <PocketView key={k} pocket={p} cols={binder.cols} matched={matched} dim={Boolean(query) && !matched} flagged={Boolean(p && flaggedIds.has(p.item.entry.id))} />;
        })}
      </div>
    </div>
  );
}

/** Asks whether the binder's pages can move, which decides how space is planned. */
export function BinderTypeChoice({ value, onChange }: { value?: 'ring' | 'fixed'; onChange: (t: 'ring' | 'fixed') => void }) {
  const options = [
    ['ring', 'Ring binder', 'Pages can be added, removed or moved (3-ring, D-ring). Each section starts on a new page; add a page when one fills up.'],
    ['fixed', 'Fixed pages', "Zip or bound binder: the pages can't move. Each section gets a set number of pages with room to grow."],
  ] as const;
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Kind of binder">
      {options.map(([v, label, hint]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm ${value === v ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={() => onChange(v)}>
          <span className="font-semibold">{label}</span>
          <span className="text-xs text-muted">{hint}</span>
        </button>
      ))}
    </div>
  );
}

export function BinderPages({ binder, items, onEdit }: { binder: BinderDef; items: SearchItem[]; onEdit: () => void }) {
  const { settings } = useCollection();
  const toast = useToast();
  const wide = useWide();
  const [page, setPage] = useSessionState(`binder.page.${binder.id}`, 1);
  const [find, setFind] = useState('');
  const per = binder.cols * binder.rows;
  const layout = useMemo(() => layoutBinder(items, binder), [items, binder]);
  const { pages } = layout;
  const proposal = useMemo(() => (binder.type === 'fixed' ? planBinder(items, binder) : null), [items, binder]);
  // Cards per section (for the free-pocket counts in a plan preview).
  const usedBySection = useMemo(() => new Map(layoutBinder(items, { ...binder, type: 'ring' }).sections.map((s) => [s.label, s.used])), [items, binder]);
  const pageCount = Math.max(1, pages.length);
  const totalPages = binder.sheets > 0 ? binder.sheets * 2 : 0;
  const pocketsUsed = pages.reduce((s, p) => s + p.pockets.length, 0) + layout.overflow.length;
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
  const sortInfo = BINDER_SORTS.find((x) => x.value === binder.sort) ?? BINDER_SORTS[0];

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
        if (normalizeName(p.item.name).includes(query)) out.push({ name: p.item.name, page: pi + 1, pocket: k + 1, row: Math.floor(k / binder.cols) + 1, col: (k % binder.cols) + 1 });
      }),
    );
    return out;
  }, [pages, query, binder.cols]);

  const usePlan = async () => {
    if (!proposal?.plan) return;
    await saveBinder({ ...binder, plan: proposal.plan });
    toast.show({ message: 'Page plan saved. New cards go into their section’s free pockets.', tone: 'success' });
  };

  if (!binder.type) {
    return (
      <div className="card p-4">
        <h2 className="mb-1 font-semibold">What kind of binder is {binder.name}?</h2>
        <p className="mb-3 text-sm text-muted">This decides how space is laid out.</p>
        <BinderTypeChoice onChange={(t) => void saveBinder({ ...binder, type: t })} />
      </div>
    );
  }

  const planSections = proposal?.plan?.sections ?? [];
  const planStarts = planSections.map((_, i) => 1 + planSections.slice(0, i).reduce((t, x) => t + x.pages, 0));

  return (
    <div className="pb-8">
      <div className="card mb-3 flex flex-wrap items-center gap-2 p-3 text-sm">
        <span className="min-w-0 flex-1">
          <b>{pocketsUsed}</b> card{pocketsUsed === 1 ? '' : 's'} · {binder.cols} × {binder.rows} pages · {binder.type === 'fixed' ? 'fixed pages' : 'ring binder'}
          {totalPages > 0 && <span className="text-muted"> · {Math.max(0, totalPages * per - pocketsUsed)} of {totalPages * per} pockets free</span>}
          <span className="block text-xs text-muted">{sortInfo.label}</span>
        </span>
        <button className="btn btn-sm" onClick={onEdit}>
          <Icon name="settings" size={16} /> Binder setup
        </button>
      </div>

      {binder.type === 'ring' && totalPages > 0 && pages.length > totalPages && (
        <p className="card mb-3 border-warn/50 p-3 text-sm text-warn">
          These cards take {pages.length} pages but the binder has {totalPages} ({binder.sheets} sheets). Add sheets, or move some cards to another binder.
        </p>
      )}

      {binder.type === 'fixed' && !totalPages && (
        <div className="card mb-3 border-warn/50 p-3 text-sm">
          A fixed binder needs its number of sheets so its space can be planned.{' '}
          <button className="font-semibold text-accent underline" onClick={onEdit}>
            Set it in Binder setup
          </button>
        </div>
      )}

      {binder.type === 'fixed' && totalPages > 0 && layout.needsPlan && proposal && (
        <div className="card mb-3 p-3 text-sm">
          <h3 className="font-semibold">{binder.plan ? 'Re-plan the pages' : 'Plan the pages'}</h3>
          {binder.plan && <p className="mt-1 text-warn">The saved plan was made for a different layout, size or sort.</p>}
          {proposal.plan ? (
            <>
              <p className="mt-1 text-muted">The pages can't move, so each section gets its own pages, with the spare room shared out by section size. Suggested for {totalPages} pages:</p>
              <ul className="mt-2 grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
                {planSections.map((sct, i) => (
                  <li key={sct.label || 'all'} className="flex justify-between gap-2">
                    <span>{sct.label || 'All cards'}</span>
                    <span className="tabular-nums text-muted">
                      p.{planStarts[i]}
                      {sct.pages > 1 ? `–${planStarts[i] + sct.pages - 1}` : ''} · {sct.pages * per - (usedBySection.get(sct.label) ?? 0)} free
                    </span>
                  </li>
                ))}
              </ul>
              <button className="btn btn-sm btn-primary mt-3" onClick={usePlan}>
                Use this plan
              </button>
            </>
          ) : (
            <p className="mt-1 text-danger">
              These cards need at least {proposal.neededPages} pages (every section gets at least one) but the binder has {totalPages}. Add sheets, stack copies in one pocket, pick a sort with fewer sections, or move cards to another binder.
            </p>
          )}
        </div>
      )}

      {layout.overflow.length > 0 && (
        <div className="card mb-3 border-warn/50 p-3 text-sm">
          <p className="font-semibold text-warn">
            {layout.overflow.length} card{layout.overflow.length === 1 ? " doesn't" : "s don't"} fit in their section's pages
          </p>
          <p className="mt-1 text-muted">
            {[...new Set(layout.overflow.map((p) => p.section))]
              .map((sec) => {
                const names = layout.overflow.filter((p) => p.section === sec).map((p) => p.item.name);
                return `${sec || 'Cards'}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}`;
              })
              .join(' · ')}
          </p>
          {proposal?.plan ? (
            <button className="btn btn-sm mt-2" onClick={usePlan}>
              Re-plan the pages (cards will move pages)
            </button>
          ) : (
            <p className="mt-1 text-xs text-muted">The binder is too full to re-plan; move some cards to another binder.</p>
          )}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input min-w-[10rem] flex-1" placeholder={`Find a card in ${binder.name}`} aria-label="Find a card in the binder" value={find} onChange={(e) => setFind(e.target.value)} />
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

      {layout.sections.filter((s) => s.label).length > 1 && (
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Go to section">
          {layout.sections
            .filter((s) => s.label)
            .map((sct) => (
              <button key={sct.label} className="chip shrink-0" aria-pressed={shownPages.some((n) => pages[n - 1]?.sections.includes(sct.label))} onClick={() => setPage(sct.firstPage)}>
                {sct.label}{' '}
                <span className="text-xs text-muted">
                  p.{sct.firstPage}
                  {binder.type === 'fixed' && !layout.needsPlan ? ` · ${sct.capacity - sct.used} free` : ''}
                </span>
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
            <span className="text-muted">Not in this binder{layout.overflow.some((p) => normalizeName(p.item.name).includes(query)) ? " (it's in the list of cards that don't fit)" : ''}.</span>
          )}
        </div>
      )}

      {pages.length === 0 ? (
        <p className="card p-4 text-sm text-muted">This binder is empty. Move cards here from a card's page, search results or the To pull list.</p>
      ) : (
        <div className="flex gap-4">
          {wide && shownPages.length === 1 && shownPages[0] === 1 && <div className="hidden flex-1 lg:block" aria-hidden />}
          {shownPages.map((n) => (
            <Page key={n} number={n} pockets={Array.from({ length: per }, (_, k) => pages[n - 1]?.pockets[k])} sections={pages[n - 1]?.sections ?? []} binder={binder} settings={settings} query={query} flaggedIds={flaggedIds} />
          ))}
          {wide && shownPages.length === 1 && shownPages[0] !== 1 && <div className="hidden flex-1 lg:block" aria-hidden />}
        </div>
      )}
      {flaggedIds.size > 0 && (
        <p className="mt-3 text-xs text-muted">
          <span className="inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-warn" /> Orange outline: now worth ${threshold.toFixed(2)} or less, so it could leave the binder.
        </p>
      )}
    </div>
  );
}

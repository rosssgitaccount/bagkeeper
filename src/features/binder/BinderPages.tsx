import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import type { BinderDef, BinderPlan, Settings } from '../../db/types';
import { fillBinderPockets, rearrangeBinder, rearrangeBinderPart } from '../../db/repo';
import { undoLast } from '../../db/write';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { Dialog } from '../../components/Dialog';
import { Carousel } from '../../components/Carousel';
import { EntryEditDialog } from '../bag/EntryEditDialog';
import { useToast } from '../../components/Toast';
import { formatMoney, unitPrice, usdPrice } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import type { SearchItem } from '../../search/matcher';
import { BINDER_SORTS, planBinder, planMatches, withSectionPages, type Pocket } from '../../storage/binderPages';
import { arrangePart, capacityOf, fillPockets, pagesFromSlots, perPage, type ArrangeScope } from '../../storage/binderSlots';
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

function PocketView({ pocket, cols, matched, dim, flagged, onOpen }: { pocket?: Pocket; cols: number; matched: boolean; dim: boolean; flagged: boolean; onOpen: () => void }) {
  if (!pocket) return <div className={`aspect-[488/680] rounded-[4.75%] border border-dashed border-line/80 bg-surface/40 ${dim ? 'opacity-30' : ''}`} aria-label="Empty pocket" />;
  const i = pocket.item;
  const ring = matched ? 'ring-4 ring-accent' : flagged ? 'ring-2 ring-warn' : '';
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Show ${i.name}`}
      className={`relative block w-full rounded-[4.75%] text-left transition-opacity ${ring} ${dim ? 'opacity-30' : ''}`}
      title={`${i.name}${pocket.quantity > 1 ? ` ×${pocket.quantity}` : ''} · ${i.card?.set.toUpperCase()} #${i.card?.collector_number}${flagged ? ' · could leave the binder' : ''}`}
    >
      <CardImage card={i.card} name={i.name} size={cols <= 3 ? 'normal' : 'small'} lang={i.entry.language} />
      <span className="absolute left-1 top-1 flex gap-0.5">
        <FoilMark finish={i.entry.finish} />
      </span>
      {pocket.quantity > 1 && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{pocket.quantity}</span>}
    </button>
  );
}

interface Viewed {
  pocket: Pocket;
  page: number;
  /** 0-based pocket on the page. */
  index: number;
}

/** One card in the binder viewer: where it sits, the picture, and the essentials. */
function ViewerSlide({ v, binder, settings, onEdit }: { v: Viewed; binder: BinderDef; settings: Settings; onEdit: () => void }) {
  const i = v.pocket.item;
  const price = unitPrice(i.card, i.entry.finish, settings);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-4">
      <div className="text-center">
        <div className="font-mono text-xl font-bold">
          Page {v.page} · Pocket {v.index + 1}
        </div>
        <div className="text-xs text-muted">
          row {Math.floor(v.index / binder.cols) + 1}, column {(v.index % binder.cols) + 1}
          {v.pocket.section ? ` · ${v.pocket.section}` : ''}
        </div>
      </div>
      <div className="w-full max-w-[min(100%,52dvh)]">
        <CardImage card={i.card} name={i.name} size="normal" eager lang={i.entry.language} />
      </div>
      <div className="w-full text-center">
        <div className="text-lg font-semibold">{i.name}</div>
        <div className="mt-1 flex flex-wrap justify-center gap-2 text-sm">
          {v.pocket.quantity > 1 && <span className="rounded-md bg-raised px-2 py-1 font-semibold">×{v.pocket.quantity}</span>}
          <FoilMark finish={i.entry.finish} />
          <span className="rounded-md bg-raised px-2 py-1">{formatMoney(price, settings.currency)}</span>
          <span className="rounded-md bg-raised px-2 py-1 uppercase">
            {i.card?.set} #{i.card?.collector_number}
          </span>
          {i.entry.condition !== 'NM' && <span className="rounded-md bg-raised px-2 py-1">{i.entry.condition}</span>}
        </div>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button className="btn btn-sm" onClick={onEdit}>
            <Icon name="flip" size={16} /> Edit / change version
          </button>
          {i.card && (
            <Link className="btn btn-sm" to={`/card/${i.card.id}`}>
              Card details
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function Page({ number, pockets, sections, binder, settings, query, flaggedIds, onOpen }: { number: number; pockets: (Pocket | undefined)[]; sections: string[]; binder: BinderDef; settings: Settings; query: string; flaggedIds: Set<string>; onOpen: (page: number, index: number) => void }) {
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
          return <PocketView key={k} pocket={p} cols={binder.cols} matched={matched} dim={Boolean(query) && !matched} flagged={Boolean(p && flaggedIds.has(p.item.entry.id))} onOpen={() => onOpen(number, k)} />;
        })}
      </div>
    </div>
  );
}

function ArrangeOption({ checked, onSelect, title, children }: { checked: boolean; onSelect: () => void; title: string; children: React.ReactNode }) {
  return (
    <div role="radio" aria-checked={checked} tabIndex={0} className={`cursor-pointer rounded-lg border p-3 ${checked ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={onSelect} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), onSelect())}>
      <div className="font-semibold">{title}</div>
      <div className="text-xs text-muted">{children}</div>
    </div>
  );
}

/** Asks whether the binder's pages can move, which decides how space is planned. */
export function BinderTypeChoice({ value, onChange }: { value?: 'ring' | 'fixed'; onChange: (t: 'ring' | 'fixed') => void }) {
  const options = [
    ['ring', 'Ring binder', 'Pages can be added, removed or moved (3-ring, D-ring).'],
    ['fixed', 'Fixed pages', "Zip or bound binder: the pages can't move. The pages are divided among the sections (colors, …)."],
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

/** Pages per section for a fixed binder: split evenly, each count adjustable. */
function PlanEditor({ binder, items, onDone }: { binder: BinderDef; items: SearchItem[]; onDone: () => void }) {
  const toast = useToast();
  const total = binder.sheets * 2;
  const fresh = useMemo(() => planBinder(items, binder), [items, binder]);
  const [draft, setDraft] = useState<BinderPlan | null>(planMatches(binder.plan, binder) ? binder.plan : fresh.plan);
  const hasCards = items.length > 0;
  if (!draft) {
    return (
      <div className="card mb-3 p-3 text-sm text-danger">
        This sort has {fresh.neededPages} sections but the binder has {total} pages. Add sheets or pick a sort with fewer sections.
      </div>
    );
  }
  let first = 1;
  const save = async (rearrange: boolean) => {
    await saveBinder({ ...binder, plan: { ...draft, at: Date.now() } });
    if (rearrange) await rearrangeBinder(binder.id);
    toast.show({ message: rearrange ? 'Plan saved and cards laid out in it' : 'Plan saved. Cards stay where they are; new cards go into their section’s pages.', tone: 'success', action: rearrange ? { label: 'Undo', onClick: async () => void (await undoLast()) } : undefined });
    onDone();
  };
  return (
    <div className="card mb-3 p-3 text-sm">
      <h3 className="font-semibold">Pages for each section</h3>
      <p className="mt-1 text-muted">
        Your {total} pages are divided evenly among the {draft.sections.length} sections. Change a number to give a section more or fewer pages; the difference comes from the sections after it.
      </p>
      <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {draft.sections.map((sct) => {
          const from = first;
          first += sct.pages;
          return (
            <li key={sct.label || 'all'} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{sct.label || 'All cards'}</span>
              <span className="text-xs tabular-nums text-muted">
                p.{from}
                {sct.pages > 1 ? `–${from + sct.pages - 1}` : ''}
              </span>
              <input
                type="number"
                inputMode="numeric"
                className="input h-9 min-h-[36px] w-16 px-2 py-0 text-sm"
                aria-label={`Pages for ${sct.label || 'all cards'}`}
                min={1}
                value={sct.pages}
                onChange={(e) => setDraft(withSectionPages(draft, sct.label, Number(e.target.value) || 1))}
              />
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        {hasCards ? (
          <>
            <button className="btn btn-sm btn-primary" onClick={() => save(true)}>
              Save and lay the cards out in it
            </button>
            <button className="btn btn-sm" onClick={() => save(false)}>
              Save; keep cards where they are
            </button>
          </>
        ) : (
          <button className="btn btn-sm btn-primary" onClick={() => save(false)}>
            Save plan
          </button>
        )}
        {planMatches(binder.plan, binder) && (
          <button className="btn btn-sm btn-ghost" onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

export function BinderPages({ binder, items, onEdit }: { binder: BinderDef; items: SearchItem[]; onEdit: () => void }) {
  const { settings } = useCollection();
  const toast = useToast();
  const wide = useWide();
  const [page, setPage] = useSessionState(`binder.page.${binder.id}`, 1);
  const [find, setFind] = useState('');
  const [editingPlan, setEditingPlan] = useState(false);
  const [confirmArrange, setConfirmArrange] = useState(false);
  // What Re-arrange covers: 'page:N', 'section' (arrangeSection) or 'all'.
  const [arrangeChoice, setArrangeChoice] = useState('all');
  const [arrangeSection, setArrangeSection] = useState('');
  const per = perPage(binder);
  const cap = capacityOf(binder);

  // Cards new to the binder (or stacks that changed size) get pockets; nothing else moves.
  const needsPockets = useMemo(() => fillPockets(items, binder).size > 0, [items, binder]);
  useEffect(() => {
    if (needsPockets) void fillBinderPockets(binder.id);
  }, [needsPockets, binder.id]);

  const layout = useMemo(() => pagesFromSlots(items, binder), [items, binder]);
  const { pages } = layout;
  const pageCount = Math.max(1, pages.length);
  const filled = pages.reduce((s, p) => s + p.pockets.filter(Boolean).length, 0);
  // Every filled pocket in binder order, for the card viewer's Previous / Next.
  const viewList = useMemo<Viewed[]>(() => pages.flatMap((p, pi) => p.pockets.map((pocket, index) => (pocket ? { pocket, page: pi + 1, index } : null)).filter((x): x is Viewed => x !== null)), [pages]);
  const [viewAt, setViewAt] = useState<number | null>(null);
  // Editing a card from the viewer: the viewer closes for the dialog and opens again on the same pocket.
  const [editing, setEditing] = useState<Viewed | null>(null);
  const openPocket = (page: number, index: number) => {
    const at = viewList.findIndex((v) => v.page === page && v.index === index);
    if (at >= 0) setViewAt(at);
  };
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
  const planned = binder.type === 'fixed' && planMatches(binder.plan, binder);

  // Sections: planned page ranges (fixed binders) or where each section's cards are.
  const sections = useMemo(() => {
    const out: { label: string; firstPage: number; free?: number }[] = [];
    if (planned) {
      let first = 0;
      for (const s of binder.plan!.sections) {
        const own = pages.slice(first, first + s.pages);
        out.push({ label: s.label, firstPage: first + 1, free: s.pages * per - own.reduce((t, p) => t + p.pockets.filter(Boolean).length, 0) });
        first += s.pages;
      }
      return out.filter((s) => s.label);
    }
    pages.forEach((p, i) => p.sections.forEach((sec) => sec && !out.some((o) => o.label === sec) && out.push({ label: sec, firstPage: i + 1 })));
    return out;
  }, [pages, planned, binder.plan, per]);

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

  const arrangeScope: ArrangeScope | null = arrangeChoice.startsWith('page:') ? { page: Number(arrangeChoice.slice(5)) } : arrangeChoice === 'section' ? { section: arrangeSection } : null;
  const arrangeMoves = useMemo(() => {
    if (!confirmArrange) return 0;
    if (arrangeChoice.startsWith('page:')) return arrangePart(items, binder, { page: Number(arrangeChoice.slice(5)) }).size;
    if (arrangeChoice === 'section') return arrangePart(items, binder, { section: arrangeSection }).size;
    return -1;
  }, [confirmArrange, arrangeChoice, arrangeSection, items, binder]);
  const openArrange = () => {
    const onScreen = shownPages.flatMap((n) => pages[n - 1]?.sections ?? []).filter(Boolean);
    setArrangeChoice(`page:${shownPages[0] ?? 1}`);
    setArrangeSection(onScreen[0] ?? sections[0]?.label ?? '');
    setConfirmArrange(true);
  };
  const doArrange = async () => {
    const changed = arrangeScope ? await rearrangeBinderPart(binder.id, arrangeScope) : await rearrangeBinder(binder.id);
    setConfirmArrange(false);
    const what = arrangeScope ? ('page' in arrangeScope ? `Page ${arrangeScope.page}` : arrangeScope.section) : binder.name;
    toast.show({
      message: changed ? `${what} laid out again` : `${what} was already in order`,
      tone: 'success',
      action: changed ? { label: 'Undo', onClick: async () => void (await undoLast()) } : undefined,
    });
  };

  const matches = useMemo(() => {
    if (!query) return [];
    const out: { name: string; page: number; pocket: number; row: number; col: number }[] = [];
    pages.forEach((pk, pi) =>
      pk.pockets.forEach((p, k) => {
        if (p && normalizeName(p.item.name).includes(query)) out.push({ name: p.item.name, page: pi + 1, pocket: k + 1, row: Math.floor(k / binder.cols) + 1, col: (k % binder.cols) + 1 });
      }),
    );
    return out;
  }, [pages, query, binder.cols]);

  if (!binder.type) {
    return (
      <div className="card p-4">
        <h2 className="mb-1 font-semibold">What kind of binder is {binder.name}?</h2>
        <p className="mb-3 text-sm text-muted">This decides how its pages are used.</p>
        <BinderTypeChoice onChange={(t) => void saveBinder({ ...binder, type: t })} />
      </div>
    );
  }

  const showPlanEditor = binder.type === 'fixed' && binder.sheets > 0 && (editingPlan || !planned);

  return (
    <div className="pb-8">
      <div className="card mb-3 flex flex-wrap items-center gap-2 p-3 text-sm">
        <span className="min-w-0 flex-1">
          <b>{filled + layout.overflow.length}</b> card{filled + layout.overflow.length === 1 ? '' : 's'} · {binder.cols} × {binder.rows} pages · {binder.type === 'fixed' ? 'fixed pages' : 'ring binder'}
          {cap > 0 && <span className="text-muted"> · {Math.max(0, cap - filled)} of {cap} pockets free</span>}
          <span className="block text-xs text-muted">Cards keep their pockets; new cards fill empty ones. Layout: {sortInfo.label.replace(' (recommended)', '')}.</span>
        </span>
        {binder.type === 'fixed' && binder.sheets > 0 && planned && (
          <button className="btn btn-sm" onClick={() => setEditingPlan(true)}>
            Pages per section
          </button>
        )}
        <button className="btn btn-sm" disabled={!items.length} onClick={openArrange}>
          <Icon name="sort" size={16} /> Re-arrange…
        </button>
        <button className="btn btn-sm" onClick={onEdit}>
          <Icon name="settings" size={16} /> Setup
        </button>
      </div>

      {binder.type === 'fixed' && !binder.sheets && (
        <div className="card mb-3 border-warn/50 p-3 text-sm">
          Enter how many sheets this binder has so its pages can be divided among the sections.{' '}
          <button className="font-semibold text-accent underline" onClick={onEdit}>
            Binder setup
          </button>
        </div>
      )}

      {showPlanEditor && <PlanEditor key={`${binder.plan?.at ?? 0}-${binder.sheets}-${binder.sort}`} binder={binder} items={items} onDone={() => setEditingPlan(false)} />}

      {binder.type === 'ring' && cap > 0 && pages.length > cap / per && (
        <p className="card mb-3 border-warn/50 p-3 text-sm text-warn">
          These cards reach page {pages.length} but the binder has {cap / per} pages ({binder.sheets} sheets). Add sheets, or move some cards to another binder.
        </p>
      )}

      {layout.overflow.length > 0 && (
        <div className="card mb-3 border-warn/50 p-3 text-sm">
          <p className="font-semibold text-warn">
            The binder is full: {layout.overflow.length} card{layout.overflow.length === 1 ? " doesn't" : "s don't"} have a pocket
          </p>
          <p className="mt-1 text-muted">{layout.overflow.map((p) => p.item.name).slice(0, 8).join(', ')}{layout.overflow.length > 8 ? '…' : ''}</p>
          <p className="mt-1 text-xs text-muted">Take some cards out (their pockets free up for these), add sheets, or move cards to another binder.</p>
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

      {sections.length > 1 && (
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Go to section">
          {sections.map((sct) => (
            <button key={sct.label} className="chip shrink-0" aria-pressed={shownPages.some((n) => pages[n - 1]?.sections.includes(sct.label))} onClick={() => setPage(sct.firstPage)}>
              {sct.label}{' '}
              <span className="text-xs text-muted">
                p.{sct.firstPage}
                {sct.free !== undefined ? ` · ${sct.free} free` : ''}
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
            <span className="text-muted">Not in this binder{layout.overflow.some((p) => normalizeName(p.item.name).includes(query)) ? " (it's waiting for a free pocket)" : ''}.</span>
          )}
        </div>
      )}

      {pages.length === 0 ? (
        <p className="card p-4 text-sm text-muted">This binder is empty. Move cards here from a card's page, search results or the To pull list.</p>
      ) : (
        <div className="flex gap-4">
          {wide && shownPages.length === 1 && shownPages[0] === 1 && <div className="hidden flex-1 lg:block" aria-hidden />}
          {shownPages.map((n) => (
            <Page key={n} number={n} pockets={Array.from({ length: per }, (_, k) => pages[n - 1]?.pockets[k])} sections={pages[n - 1]?.sections ?? []} binder={binder} settings={settings} query={query} flaggedIds={flaggedIds} onOpen={openPocket} />
          ))}
          {wide && shownPages.length === 1 && shownPages[0] !== 1 && <div className="hidden flex-1 lg:block" aria-hidden />}
        </div>
      )}
      {flaggedIds.size > 0 && (
        <p className="mt-3 text-xs text-muted">
          <span className="inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-warn" /> Orange outline: now worth ${threshold.toFixed(2)} or less, so it could leave the binder.
        </p>
      )}

      {viewAt !== null && (
        <Carousel
          items={viewList}
          startIndex={viewAt}
          title={binder.name}
          getKey={(v) => `${v.page}-${v.index}`}
          onClose={() => setViewAt(null)}
          renderSlide={(v) => (
            <ViewerSlide
              v={v}
              binder={binder}
              settings={settings}
              onEdit={() => {
                setEditing(v);
                setViewAt(null);
              }}
            />
          )}
        />
      )}
      {editing && (
        <EntryEditDialog
          item={editing.pocket.item}
          onClose={() => {
            const at = viewList.findIndex((v) => v.page === editing.page && v.index === editing.index);
            setEditing(null);
            if (at >= 0) setViewAt(at);
          }}
        />
      )}

      <Dialog
        open={confirmArrange}
        onClose={() => setConfirmArrange(false)}
        title="Re-arrange"
        footer={
          <>
            <button className="btn" onClick={() => setConfirmArrange(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={arrangeMoves === 0} onClick={doArrange}>
              Re-arrange
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-2 text-sm" role="radiogroup" aria-label="What to re-arrange">
          {shownPages.map((n) => (
            <ArrangeOption key={n} checked={arrangeChoice === `page:${n}`} onSelect={() => setArrangeChoice(`page:${n}`)} title={`Just page ${n}`}>
              Sorts the cards on this page; its empty pockets end up at the end of the page. Nothing else moves.
            </ArrangeOption>
          ))}
          {sections.length > 0 && (
            <ArrangeOption checked={arrangeChoice === 'section'} onSelect={() => setArrangeChoice('section')} title="Just one section">
              <select
                className="select mt-1 h-10 w-full"
                aria-label="Section to re-arrange"
                value={arrangeSection}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  setArrangeSection(e.target.value);
                  setArrangeChoice('section');
                }}
              >
                {sections.map((sct) => (
                  <option key={sct.label} value={sct.label}>
                    {sct.label}
                  </option>
                ))}
              </select>
              <span className="mt-1 block">
                Sorts that section's cards within {planned ? 'its pages' : 'the pages it is on'}, closing up its gaps. Other sections stay as they are.
              </span>
            </ArrangeOption>
          )}
          <ArrangeOption checked={arrangeChoice === 'all'} onSelect={() => setArrangeChoice('all')} title={`The whole binder`}>
            Every card is laid out again from the first pocket, {sortInfo.label.replace(' (recommended)', '').toLowerCase()}
            {planned ? ', each section in its own pages' : ''}. Most cards will change pockets.
          </ArrangeOption>
          <p className="text-xs text-muted">
            {arrangeMoves > 0
              ? `${arrangeMoves} card${arrangeMoves === 1 ? '' : 's'} will change pockets; move them in the real binder to match.`
              : arrangeMoves === 0
                ? 'Already in order: nothing would move.'
                : 'Normally you never need this: cards keep their pockets and new ones fill the gaps.'}
          </p>
        </div>
      </Dialog>
    </div>
  );
}

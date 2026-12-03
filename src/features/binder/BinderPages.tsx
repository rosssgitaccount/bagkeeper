import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import type { BinderDef, BinderPlan, Settings } from '../../db/types';
import { fillBinderPockets, fulfillWish, moveBinderPocket, rearrangeBinder, rearrangeBinderPart, removeWish } from '../../db/repo';
import { AddWishDialog } from '../wishlist/AddWishDialog';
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
import { arrangePart, capacityOf, describeSlot, fillPockets, pagesFromSlots, perPage, type ArrangeScope } from '../../storage/binderSlots';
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

interface PocketDrag {
  slot: number;
  moveMode: boolean;
  /** This pocket's card is the one picked up (tap-to-move) or being dragged. */
  lifted: boolean;
  /** A dragged card would land here. */
  target: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLElement>, slot: number, filled: boolean) => void;
  onTap: (slot: number, filled: boolean) => boolean;
  /** Outside "Move cards": tap an empty pocket to plan a (wanted) card there. */
  onPlan: (slot: number) => void;
  /** The pocket under the mouse (or focused), for the zoom key. */
  onHover: (slot: number | null) => void;
}

function PocketView({ pocket, cols, matched, dim, flagged, onOpen, drag }: { pocket?: Pocket; cols: number; matched: boolean; dim: boolean; flagged: boolean; onOpen: () => void; drag: PocketDrag }) {
  const targetRing = drag.target ? 'ring-4 ring-accent ring-offset-2 ring-offset-surface' : '';
  if (!pocket) {
    const cls = `block aspect-[488/680] w-full rounded-[4.75%] border border-dashed border-line/80 bg-surface/40 ${dim ? 'opacity-30' : ''} ${targetRing}`;
    return drag.moveMode ? (
      <button type="button" data-slot={drag.slot} className={cls} aria-label="Empty pocket: move the picked card here" onClick={() => drag.onTap(drag.slot, false)} style={{ touchAction: 'none' }} />
    ) : (
      <button type="button" data-slot={drag.slot} className={`${cls} group flex items-center justify-center text-muted/0 hover:text-muted focus-visible:text-muted`} aria-label="Empty pocket: plan a card here" title="Plan a card here (wanted)" onClick={() => drag.onPlan(drag.slot)}>
        <Icon name="plus" size={20} />
      </button>
    );
  }
  const i = pocket.item;
  const wanted = i.entry.locationType === 'wish';
  const ring = drag.target ? targetRing : drag.lifted ? 'ring-4 ring-accent' : matched ? 'ring-4 ring-accent' : flagged ? 'ring-2 ring-warn' : wanted ? 'ring-2 ring-dashed ring-muted/60' : '';
  return (
    <button
      type="button"
      data-slot={drag.slot}
      onPointerDown={(e) => drag.onPointerDown(e, drag.slot, true)}
      onPointerEnter={(e) => e.pointerType === 'mouse' && drag.onHover(drag.slot)}
      onPointerLeave={() => drag.onHover(null)}
      onFocus={() => drag.onHover(drag.slot)}
      onBlur={() => drag.onHover(null)}
      onClick={() => {
        if (!drag.onTap(drag.slot, true)) onOpen();
      }}
      onDragStart={(e) => e.preventDefault()}
      aria-label={drag.moveMode ? `Pick up ${i.name}${wanted ? ' (wanted)' : ''}` : wanted ? `${i.name}, wanted (you don't have it yet)` : `Show ${i.name}`}
      style={drag.moveMode ? { touchAction: 'none' } : undefined}
      className={`relative block w-full select-none rounded-[4.75%] text-left transition-opacity ${ring} ${dim || drag.lifted ? 'opacity-40' : ''} ${drag.moveMode ? 'cursor-grab' : ''}`}
      title={`${i.name}${pocket.quantity > 1 ? ` ×${pocket.quantity}` : ''} · ${i.card?.set.toUpperCase()} #${i.card?.collector_number}${flagged ? ' · could leave the binder' : ''}`}
    >
      <CardImage card={i.card} name={i.name} size={cols <= 3 ? 'normal' : 'small'} lang={i.entry.language} className={wanted && !dim && !drag.lifted ? 'opacity-45 grayscale-[60%]' : ''} />
      {wanted && <span className="absolute inset-x-1 bottom-1 rounded bg-black/80 px-1 py-0.5 text-center text-[10px] font-bold uppercase tracking-wide text-white">Wanted</span>}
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

function Page({ number, pockets, sections, binder, settings, query, flaggedIds, onOpen, dragFor, fit }: { number: number; pockets: (Pocket | undefined)[]; sections: string[]; binder: BinderDef; settings: Settings; query: string; flaggedIds: Set<string>; onOpen: (page: number, index: number) => void; dragFor: (slot: number) => PocketDrag; fit?: string }) {
  const value = pockets.reduce((s, p) => s + (p && p.item.entry.locationType !== 'wish' ? (unitPrice(p.item.card, p.item.entry.finish, settings) ?? 0) * p.quantity : 0), 0);
  return (
    <div className={`min-w-0 ${fit ? '' : 'flex-1'}`} style={fit ? { width: fit } : undefined}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs text-muted">
        <span className="min-w-0 truncate">
          <span className="font-semibold text-ink">Page {number}</span>
          {sections.filter(Boolean).length > 0 && <span> · {sections.filter(Boolean).join(', ')}</span>}
        </span>
        <span className="tabular-nums">{formatMoney(value, settings.currency)}</span>
      </div>
      <div className="mx-auto grid gap-1.5 rounded-xl border border-line bg-raised/60 p-2" style={{ gridTemplateColumns: `repeat(${binder.cols}, minmax(0, 1fr))`, maxWidth: fit ? undefined : `${Math.max(binder.cols, 2) * 16}rem` }}>
        {pockets.map((p, k) => {
          const matched = Boolean(query && p && normalizeName(p.item.name).includes(query));
          const slot = (number - 1) * pockets.length + k;
          return <PocketView key={k} pocket={p} cols={binder.cols} matched={matched} dim={Boolean(query) && !matched} flagged={Boolean(p && flaggedIds.has(p.item.entry.id))} onOpen={() => onOpen(number, k)} drag={dragFor(slot)} />;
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

/** A wanted card in a pocket: got it (it becomes yours, right there), remove it, or look at it. */
function WantedDialog({ item, binder, onClose }: { item: SearchItem; binder: BinderDef; onClose: () => void }) {
  const { settings } = useCollection();
  const toast = useToast();
  const slot = item.entry.binderSlots?.[0];
  const price = unitPrice(item.card, item.entry.finish, settings);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Wanted: ${item.name}`}
      footer={
        <>
          <button
            className="btn btn-danger"
            onClick={async () => {
              await removeWish(item.entry.id);
              onClose();
              toast.show({ message: `Removed ${item.name} from this pocket`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            <Icon name="trash" size={16} /> Remove
          </button>
          <button
            className="btn btn-primary flex-1"
            onClick={async () => {
              await fulfillWish(item.entry.id);
              onClose();
              toast.show({ message: `✓ ${item.name} is yours now, in this pocket`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            <Icon name="check" size={18} /> Got it
          </button>
        </>
      }
    >
      <div className="flex gap-3 text-sm">
        <div className="w-28 shrink-0">
          <CardImage card={item.card} name={item.name} size="normal" lang={item.entry.language} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{item.name}</div>
          <div className="text-muted">
            {item.card?.set_name} · <span className="uppercase">{item.card?.set}</span> #{item.card?.collector_number}
          </div>
          <div className="mt-1">{formatMoney(price, settings.currency)} at today's prices</div>
          {slot !== undefined && <div className="mt-1 text-muted">Planned for {describeSlot(slot, binder)}</div>}
          {item.entry.notes && <div className="mt-1 italic text-muted">{item.entry.notes}</div>}
          <p className="mt-2 text-xs text-muted">You don't have this card yet; it's on your wishlist. “Got it” adds it to your collection in this pocket. Adding the same card to this binder any other way also puts it here.</p>
          {item.card && (
            <Link className="btn btn-sm mt-2" to={`/card/${item.card.id}`}>
              Card details
            </Link>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function BinderPages({ binder, items: owned, onEdit }: { binder: BinderDef; items: SearchItem[]; onEdit: () => void }) {
  const { settings, wishes, cards } = useCollection();
  // Wanted cards planned in this binder sit in pockets like the rest (shown faded), but don't count as yours.
  const wanted = useMemo<SearchItem[]>(
    () =>
      wishes
        .filter((e) => e.locationId === binder.id)
        .map((entry) => {
          const card = cards.get(entry.scryfallId);
          return { entry, card, name: card?.name ?? '', nameNorm: (card?.name ?? '').toLowerCase(), groupKey: card?.oracle_id ?? entry.scryfallId, locationLabel: 'Wanted', locSort: 0 };
        }),
    [wishes, cards, binder.id],
  );
  const items = useMemo(() => [...owned, ...wanted], [owned, wanted]);
  const [planAt, setPlanAt] = useState<number | null>(null);
  const [wishAt, setWishAt] = useState<SearchItem | null>(null);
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
  // Moving cards by hand: drag with the mouse any time; with "Move cards" on, drag with a finger or
  // tap a card and then tap where it goes. A card dropped on another swaps with it.
  const [moveMode, setMoveMode] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; x: number; y: number; over: number | null; flip: number } | null>(null);
  const pending = useRef<{ from: number; x: number; y: number; id: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const flipTimer = useRef<number | null>(null);

  // Cards new to the binder (or stacks that changed size) get pockets; nothing else moves.
  const needsPockets = useMemo(() => fillPockets(items, binder).size > 0, [items, binder]);
  useEffect(() => {
    if (needsPockets) void fillBinderPockets(binder.id);
  }, [needsPockets, binder.id]);

  const layout = useMemo(() => pagesFromSlots(items, binder), [items, binder]);
  const { pages } = layout;
  // While moving cards in a ring binder, one more empty page at the end to move cards onto.
  const extraPage = moveMode && binder.type !== 'fixed' && (!cap || (pages.length + 1) * per <= cap) ? 1 : 0;
  const pageCount = Math.max(1, pages.length + extraPage);
  const filled = pages.reduce((s, p) => s + p.pockets.filter((k) => k && k.item.entry.locationType !== 'wish').length, 0);
  const wantedCount = wanted.length;
  // Every filled pocket in binder order, for the card viewer's Previous / Next.
  const viewList = useMemo<Viewed[]>(() => pages.flatMap((p, pi) => p.pockets.map((pocket, index) => (pocket && pocket.item.entry.locationType !== 'wish' ? { pocket, page: pi + 1, index } : null)).filter((x): x is Viewed => x !== null)), [pages]);
  const [viewAt, setViewAt] = useState<number | null>(null);
  // Editing a card from the viewer: the viewer closes for the dialog and opens again on the same pocket.
  const [editing, setEditing] = useState<Viewed | null>(null);
  // Full screen (F): just the pages, as big as the screen allows. Z blows up the card under the mouse.
  const [full, setFull] = useState(false);
  const nativeFull = useRef(false);
  const hovered = useRef<number | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const enterFull = () => {
    setFull(true);
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement)
      el.requestFullscreen()
        .then(() => (nativeFull.current = true))
        .catch(() => {});
  };
  const exitFull = () => {
    setFull(false);
    if (nativeFull.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    nativeFull.current = false;
  };
  useEffect(() => {
    // The browser's own Esc (or swipe) out of full screen closes ours too.
    const on = () => {
      if (!document.fullscreenElement && nativeFull.current) {
        nativeFull.current = false;
        setFull(false);
      }
    };
    document.addEventListener('fullscreenchange', on);
    return () => {
      document.removeEventListener('fullscreenchange', on);
      if (nativeFull.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!full) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [full]);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const openPocket = (page: number, index: number) => {
    const pocket = pages[page - 1]?.pockets[index];
    if (pocket?.item.entry.locationType === 'wish') return setWishAt(pocket.item);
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
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (zoom !== null) {
        // Blown-up card: ← → go to the previous / next card, Z or Esc puts it back.
        if (k === 'z' || e.key === 'Escape' || e.key === ' ') {
          e.preventDefault();
          setZoom(null);
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = filledSlots[filledSlots.indexOf(zoom) + (e.key === 'ArrowRight' ? 1 : -1)];
          if (next !== undefined) {
            setZoom(next);
            setPage(Math.floor(next / per) + 1);
          }
        }
        return;
      }
      if (viewAt !== null || editing || confirmArrange || planAt !== null || wishAt) return;
      if (k === 'z') {
        const slot = hovered.current;
        if (slot !== null && cardAt(slot)) {
          e.preventDefault();
          setZoom(slot);
        }
        return;
      }
      if (k === 'f') {
        e.preventDefault();
        if (full) exitFull();
        else enterFull();
        return;
      }
      if (e.key === 'Escape' && full) return exitFull();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const cardAt = (slot: number) => pages[Math.floor(slot / per)]?.pockets[slot % per];
  const filledSlots = useMemo(() => pages.flatMap((p, pi) => p.pockets.map((k, i) => (k ? pi * per + i : -1))).filter((x) => x >= 0), [pages, per]);
  const moveCard = async (from: number, to: number) => {
    if (from === to) return;
    const card = cardAt(from);
    const changed = await moveBinderPocket(binder.id, from, to);
    if (!changed || !card) return;
    const swapped = cardAt(to);
    toast.show({
      message: `${swapped ? `Swapped ${card.item.name} and ${swapped.item.name}` : `Moved ${card.item.name} to page ${Math.floor(to / per) + 1}, pocket ${(to % per) + 1}`}${binder.sort === 'custom' ? '' : '. Re-arrange would sort it back; for a layout of your own, pick Custom in Setup.'}`,
      tone: 'success',
      action: { label: 'Undo', onClick: async () => void (await undoLast()) },
    });
  };
  const stopFlip = () => {
    if (flipTimer.current !== null) window.clearTimeout(flipTimer.current);
    flipTimer.current = null;
  };
  const onPocketPointerDown = (e: React.PointerEvent<HTMLElement>, slot: number, filled: boolean) => {
    if (!filled) return;
    // Mouse: drag any time. Finger or pen: only in "Move cards" (otherwise the page scrolls).
    if (e.pointerType === 'mouse' ? e.button !== 0 : !moveMode) return;
    pending.current = { from: slot, x: e.clientX, y: e.clientY, id: e.pointerId, active: false };
  };
  useEffect(() => {
    const slotAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-slot],[data-flip]');
      return { slot: el?.dataset.slot !== undefined ? Number(el.dataset.slot) : null, flip: el?.dataset.flip ? Number(el.dataset.flip) : 0 };
    };
    const move = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.id) return;
      if (!p.active) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
        p.active = true;
      }
      e.preventDefault();
      const { slot, flip } = slotAt(e.clientX, e.clientY);
      // Held over the page arrows: turn the page (again every 0.7 s while held there).
      if (flip) {
        if (flipTimer.current === null) {
          const turn = () => {
            go(flip);
            flipTimer.current = window.setTimeout(turn, 700);
          };
          flipTimer.current = window.setTimeout(turn, 500);
        }
      } else stopFlip();
      setDrag({ from: p.from, x: e.clientX, y: e.clientY, over: slot, flip });
    };
    const up = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.id) return;
      pending.current = null;
      stopFlip();
      if (!p.active) return;
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      const { slot } = slotAt(e.clientX, e.clientY);
      setDrag(null);
      setPicked(null);
      if (slot !== null && slot !== p.from) void moveCard(p.from, slot);
    };
    const cancel = (e: PointerEvent) => {
      if (pending.current?.id !== e.pointerId) return;
      pending.current = null;
      stopFlip();
      setDrag(null);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  });
  /** Tap-to-move in "Move cards". Returns true when the tap was used (so the card viewer doesn't open). */
  const onPocketTap = (slot: number, filled: boolean): boolean => {
    if (suppressClick.current) return true;
    if (!moveMode) return false;
    if (picked === null) {
      if (filled) setPicked(slot);
    } else if (picked === slot) setPicked(null);
    else {
      void moveCard(picked, slot);
      setPicked(null);
    }
    return true;
  };
  const dragFor = (slot: number): PocketDrag => ({
    slot,
    moveMode,
    lifted: picked === slot || drag?.from === slot,
    target: Boolean(drag && drag.over === slot && drag.from !== slot),
    onPointerDown: onPocketPointerDown,
    onTap: onPocketTap,
    onPlan: (slot) => setPlanAt(slot),
    onHover: (slot) => (hovered.current = slot),
  });
  const dragged = drag ? cardAt(drag.from) : undefined;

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

  const nav = (
    <div className="flex items-center gap-1">
      <button data-flip="-1" className={`icon-btn border ${drag?.flip === -1 ? 'border-accent bg-accent/20' : 'border-line'}`} aria-label={wide ? 'Previous pages' : 'Previous page'} disabled={atStart} onClick={() => go(-1)}>
        <Icon name="back" />
      </button>
      <select className="select h-11" aria-label="Go to page" value={Math.min(page, pageCount)} onChange={(e) => setPage(Number(e.target.value))}>
        {Array.from({ length: pageCount }, (_, k) => (
          <option key={k} value={k + 1}>
            Page {k + 1}
          </option>
        ))}
      </select>
      <button data-flip="1" className={`icon-btn border ${drag?.flip === 1 ? 'border-accent bg-accent/20' : 'border-line'}`} aria-label={wide ? 'Next pages' : 'Next page'} disabled={atEnd} onClick={() => go(1)}>
        <Icon name="next" />
      </button>
    </div>
  );
  const pagesView = (fit?: string) =>
    pages.length === 0 && !extraPage ? (
        <p className="card p-4 text-sm text-muted">This binder is empty. Move cards here from a card's page, search results or the To pull list.</p>
      ) : (
        <div className={`flex gap-4 ${fit ? 'justify-center' : ''}`}>
          {wide && shownPages.length === 1 && shownPages[0] === 1 && <div className={fit ? 'min-w-0' : 'hidden flex-1 lg:block'} style={fit ? { width: fit } : undefined} aria-hidden />}
          {shownPages.map((n) => (
            <Page key={n} number={n} pockets={Array.from({ length: per }, (_, k) => pages[n - 1]?.pockets[k])} sections={pages[n - 1]?.sections ?? []} binder={binder} settings={settings} query={query} flaggedIds={flaggedIds} onOpen={openPocket} dragFor={dragFor} fit={fit} />
          ))}
          {wide && shownPages.length === 1 && shownPages[0] !== 1 && <div className={fit ? 'min-w-0' : 'hidden flex-1 lg:block'} style={fit ? { width: fit } : undefined} aria-hidden />}
        </div>
    );

  const overlays = (
    <>
        {drag && dragged && (
          <div className="pointer-events-none fixed z-50 w-20 -translate-x-1/2 -translate-y-1/2 rotate-3 opacity-90 shadow-2xl" style={{ left: drag.x, top: drag.y }} aria-hidden>
            <CardImage card={dragged.item.card} name={dragged.item.name} lang={dragged.item.entry.language} />
          </div>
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
        {planAt !== null && <AddWishDialog binderId={binder.id} slot={planAt} where={`${binder.name}, ${describeSlot(planAt, binder)}`} onClose={() => setPlanAt(null)} />}
        {wishAt && <WantedDialog item={wishAt} binder={binder} onClose={() => setWishAt(null)} />}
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
        {zoom !== null && cardAt(zoom) && (() => {
          const z = cardAt(zoom)!;
          const faces = z.item.card?.card_faces?.[1]?.image_uris ? [0, 1] : [0];
          return (
            <div className="fixed inset-0 z-[55] flex flex-col items-center justify-center gap-3 bg-black/85 p-3" role="dialog" aria-modal="true" aria-label={`${z.item.name}, blown up`} onClick={() => setZoom(null)}>
              <div className="flex justify-center gap-3">
                {faces.map((face) => (
                  <div key={face} style={{ width: `min(${faces.length > 1 ? 46 : 94}vw, calc((100dvh - 5rem) * 488 / 680))` }}>
                    <CardImage card={z.item.card} face={face} name={z.item.name} size="large" eager lang={z.item.entry.language} />
                  </div>
                ))}
              </div>
              <div className="text-center text-sm text-white/90">
                <b>{z.item.name}</b>
                {z.quantity > 1 ? ` ×${z.quantity}` : ''} · Page {Math.floor(zoom / per) + 1}, pocket {(zoom % per) + 1}
                {z.item.entry.locationType === 'wish' ? ' · wanted' : ''}
                <span className="ml-2 hidden text-white/60 sm:inline">← → next card · Z or Esc to close</span>
              </div>
            </div>
          );
        })()}
    </>
  );
  const fitWidth = `calc((100dvh - ${7.5 + (binder.rows - 1) * 0.375 + 1}rem - 2px) * ${(binder.cols * 488) / (binder.rows * 680)} + ${(binder.cols - 1) * 0.375 + 1}rem + 2px)`;

  if (full)
    return (
      <>
        <div className="fixed inset-0 z-40 flex flex-col bg-bg" role="dialog" aria-label={`${binder.name}, full screen`}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
            <span className="min-w-0 flex-1 truncate font-semibold">{binder.name}</span>
            {wide && <span className="text-xs text-muted">Z blows up the card under the mouse</span>}
            {nav}
            <button className="btn btn-sm" onClick={exitFull} aria-label="Exit full screen" title="Exit full screen (F or Esc)">
              <Icon name="shrink" size={16} /> <span className="hidden sm:inline">Exit full screen</span>
            </button>
          </div>
          <div
            className="flex min-h-0 flex-1 items-center overflow-auto p-3"
            onTouchStart={(e) => (swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
            onTouchEnd={(e) => {
              const st = swipe.current;
              swipe.current = null;
              if (!st || moveMode) return;
              const dx = e.changedTouches[0].clientX - st.x;
              const dy = e.changedTouches[0].clientY - st.y;
              if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
            }}
          >
            <div className="w-full">{pagesView(fitWidth)}</div>
          </div>
        </div>
        {overlays}
      </>
    );

  const showPlanEditor = binder.type === 'fixed' && binder.sheets > 0 && (editingPlan || !planned);

  return (
    <div className="pb-8">
      <div className="card mb-3 flex flex-wrap items-center gap-2 p-3 text-sm">
        <span className="min-w-0 flex-1">
          <b>{filled + layout.overflow.length}</b> card{filled + layout.overflow.length === 1 ? '' : 's'}
          {wantedCount > 0 && <span className="text-muted"> + {wantedCount} wanted</span>} · {binder.cols} × {binder.rows} pages · {binder.type === 'fixed' ? 'fixed pages' : 'ring binder'}
          {cap > 0 && <span className="text-muted"> · {Math.max(0, cap - filled)} of {cap} pockets free</span>}
          <span className="block text-xs text-muted">Cards keep their pockets; new cards fill empty ones. Layout: {sortInfo.label.replace(' (recommended)', '')}. Tap an empty pocket to plan a card you want there.</span>
        </span>
        {binder.type === 'fixed' && binder.sheets > 0 && planned && (
          <button className="btn btn-sm" onClick={() => setEditingPlan(true)}>
            Pages per section
          </button>
        )}
        <button
          className={`btn btn-sm ${moveMode ? 'btn-primary' : ''}`}
          disabled={!items.length}
          aria-pressed={moveMode}
          onClick={() => {
            setMoveMode((m) => !m);
            setPicked(null);
          }}
        >
          <Icon name="move" size={16} /> {moveMode ? 'Done moving' : 'Move cards'}
        </button>
        <button className="btn btn-sm" disabled={!items.length} onClick={openArrange}>
          <Icon name="sort" size={16} /> Re-arrange…
        </button>
        <button className="btn btn-sm" onClick={enterFull} title="Full screen (F)">
          <Icon name="expand" size={16} /> Full screen
        </button>
        <button className="btn btn-sm" onClick={onEdit}>
          <Icon name="settings" size={16} /> Setup
        </button>
        {wide && <span className="basis-full text-xs text-muted">Keys: ← → turn pages · F full screen · Z blows up the card under the mouse (← → for the next card)</span>}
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

      {moveMode && (
        <div className="card mb-3 border-accent/60 bg-accent/10 p-3 text-sm" role="status">
          {picked !== null && cardAt(picked)
            ? `${cardAt(picked)!.item.name} picked up: tap the pocket it goes in (a card there swaps places with it), or tap it again to put it down.`
            : 'Drag a card to another pocket, or tap a card and then tap where it goes. Dropping on a card swaps the two. Hold a card over ‹ › to turn the page.'}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input min-w-[10rem] flex-1" placeholder={`Find a card in ${binder.name}`} aria-label="Find a card in the binder" value={find} onChange={(e) => setFind(e.target.value)} />
        {nav}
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

      {pagesView()}
      {flaggedIds.size > 0 && (
        <p className="mt-3 text-xs text-muted">
          <span className="inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-warn" /> Orange outline: now worth ${threshold.toFixed(2)} or less, so it could leave the binder.
        </p>
      )}
      {overlays}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { CardImage } from '../../components/CardImage';
import { CardZoom, useCardZoom } from '../../components/CardZoom';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { unitPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { GROUP_BY, groupCards, SORT_BY, type GroupBy, type SortBy } from '../../decks/visual';
import { GRID_SIZES, planStatus, type GridSize, type PlanInfo } from './CubeGrid';

export type DeckView = 'list' | 'stacks' | 'grid';

/** Height of a card over its width. */
const ASPECT = 88 / 63;
/** How much of each card shows in a stack (its name bar), as a share of the card's width. */
const PEEK = 0.16;
const PREVIEW_W = 260;

/** List / Stacks / Pictures, and (for the pictures) how to group, sort and size them. */
export function DeckViewBar({
  view,
  setView,
  groupBy,
  setGroupBy,
  sortBy,
  setSortBy,
  size,
  setSize,
}: {
  view: DeckView;
  setView: (v: DeckView) => void;
  groupBy?: GroupBy;
  setGroupBy?: (v: GroupBy) => void;
  sortBy?: SortBy;
  setSortBy?: (v: SortBy) => void;
  size: GridSize;
  setSize: (v: GridSize) => void;
}) {
  const VIEWS: { value: DeckView; label: string; icon: string }[] = [
    { value: 'list', label: 'List', icon: 'list' },
    { value: 'stacks', label: 'Stacks', icon: 'layers' },
    { value: 'grid', label: 'Pictures', icon: 'grid' },
  ];
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex gap-1" role="radiogroup" aria-label="View">
        {VIEWS.map((v) => (
          <button key={v.value} role="radio" aria-checked={view === v.value} className={`btn btn-sm ${view === v.value ? 'btn-primary' : ''}`} onClick={() => setView(v.value)}>
            <Icon name={v.icon} size={16} /> {v.label}
          </button>
        ))}
      </div>
      {view !== 'list' && groupBy && setGroupBy && (
        <label className="flex items-center gap-2 text-sm">
          Group by
          <select className="select h-9 min-h-[36px] w-auto py-0" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
            {GROUP_BY.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {view !== 'list' && sortBy && setSortBy && (
        <label className="flex items-center gap-2 text-sm">
          Sort
          <select className="select h-9 min-h-[36px] w-auto py-0" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)}>
            {SORT_BY.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {view !== 'list' && (
        <label className="flex items-center gap-2 text-sm">
          Size
          <select className="select h-9 min-h-[36px] w-auto py-0" value={size} onChange={(e) => setSize(e.target.value as GridSize)}>
            {GRID_SIZES.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/**
 * A deck as pictures: overlapping stacks (only each card's name bar shows; hover one for a big preview)
 * or a grid, in columns by mana value, type or color. Planned cards are in it too: faded when they're
 * still to get, outlined when they're yours but not in the deck yet.
 */
export function DeckVisual({
  items,
  layout,
  groupBy,
  sortBy,
  size,
  commanders,
  planInfo,
}: {
  items: SearchItem[];
  layout: 'stacks' | 'grid';
  groupBy: GroupBy;
  sortBy: SortBy;
  size: GridSize;
  commanders: string[];
  planInfo?: PlanInfo;
}) {
  const { settings } = useCollection();
  const groups = useMemo(() => {
    const price = (i: SearchItem) => unitPrice(i.card, i.entry.finish, settings) ?? 0;
    const cmp = (a: SearchItem, b: SearchItem) => (sortBy === 'price' ? price(b) - price(a) : sortBy === 'mv' ? (a.card?.cmc ?? 0) - (b.card?.cmc ?? 0) : 0) || a.name.localeCompare(b.name);
    return groupCards(items, groupBy, commanders, cmp);
  }, [items, groupBy, sortBy, commanders, settings]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const zoom = useCardZoom(flat.length);
  const [preview, setPreview] = useState<{ item: SearchItem; left: number; top: number } | null>(null);
  useEffect(() => {
    if (!preview) return;
    const clear = () => setPreview(null);
    window.addEventListener('scroll', clear, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', clear, { capture: true });
  }, [preview]);

  const px = GRID_SIZES.find((g) => g.value === size)?.px ?? 170;
  const z = zoom.at !== null ? flat[zoom.at] : undefined;
  const hasPlanned = items.some((i) => i.entry.locationType === 'wish');
  let n = 0;

  const tile = (i: SearchItem, k: number, stacked: boolean) => {
    const at = n++;
    const st = planStatus(i, planInfo);
    const hover = zoom.hover(at);
    return (
      <Link
        key={i.entry.id}
        to={i.card ? `/card/${i.card.id}` : '#'}
        className={`relative block rounded-[4.75%] hover:ring-2 hover:ring-accent/70 ${st && !st.faded ? 'outline-dashed outline-2 outline-offset-1 outline-accent' : ''}`}
        style={stacked && k ? { marginTop: -px * (ASPECT - PEEK) } : undefined}
        title={stacked ? undefined : `${i.name}${st ? ` (${st.title})` : ''}`}
        aria-label={`${i.entry.quantity > 1 ? `${i.entry.quantity} ` : ''}${i.name}${st ? `, ${st.text}` : ''}`}
        {...hover}
        onPointerEnter={(e) => {
          hover.onPointerEnter(e);
          if (!stacked || e.pointerType !== 'mouse') return;
          const r = e.currentTarget.getBoundingClientRect();
          const right = r.right + 12 + PREVIEW_W <= window.innerWidth;
          const h = PREVIEW_W * ASPECT;
          setPreview({ item: i, left: right ? r.right + 12 : Math.max(8, r.left - 12 - PREVIEW_W), top: Math.min(Math.max(8, r.top), window.innerHeight - h - 8) });
        }}
        onPointerLeave={() => {
          hover.onPointerLeave();
          setPreview(null);
        }}
      >
        <CardImage card={i.card} name={i.name} size={px >= 150 ? 'normal' : 'small'} lang={i.entry.language} className={st?.faded ? 'opacity-45 grayscale-[60%]' : ''} />
        {/* Badges sit in the name bar, the part of a stacked card that shows. */}
        <span className="absolute right-[4%] top-[2.5%] flex items-center gap-1">
          <FoilMark finish={i.entry.finish} />
          {i.entry.quantity > 1 && <span className="rounded bg-black/80 px-1.5 text-xs font-bold text-white">×{i.entry.quantity}</span>}
        </span>
        {!stacked && st && (
          <span className={`absolute inset-x-1 bottom-1 truncate rounded px-1 py-0.5 text-center text-[10px] font-bold uppercase tracking-wide ${st.faded ? 'bg-black/80 text-white' : 'bg-ok/90 text-black'}`}>{st.text}</span>
        )}
      </Link>
    );
  };

  const count = (list: SearchItem[]) => list.reduce((t, i) => t + i.entry.quantity, 0);

  return (
    <div className="mb-4" data-swipe="deck-pictures">
      {hasPlanned && (
        <p className="mb-2 text-xs text-muted">
          Planned cards are included: <span className="font-semibold">faded</span> ones are still to get, <span className="font-semibold">outlined</span> ones are yours but not in the deck yet. Switch to List to change
          them.
        </p>
      )}
      {layout === 'stacks' ? (
        <div className="-mx-4 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0">
          <div className="flex items-start gap-3 sm:flex-wrap">
            {groups.map((g) => (
              <section key={g.key} className="shrink-0" style={{ width: px }} aria-label={`${g.title}, ${count(g.items)}`}>
                <h3 className="mb-1.5 flex items-baseline justify-between gap-1 text-xs font-semibold text-muted">
                  <span className="truncate uppercase tracking-wide">{g.title}</span>
                  <span className="tabular-nums">{count(g.items)}</span>
                </h3>
                <div className="flex flex-col pt-0.5">{g.items.map((i, k) => tile(i, k, true))}</div>
              </section>
            ))}
          </div>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="mb-5">
            <h2 className="section-title mb-1.5">
              {g.title} · {count(g.items)}
            </h2>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${px}px, 45%), 1fr))` }}>
              {g.items.map((i, k) => tile(i, k, false))}
            </div>
          </section>
        ))
      )}
      {layout === 'stacks' && <p className="hidden text-xs text-muted lg:block">Hover a card to see it; Z blows it up (← → for the next card).</p>}
      {preview && (
        <div className="pointer-events-none fixed z-50 drop-shadow-2xl" style={{ left: preview.left, top: preview.top, width: PREVIEW_W }} aria-hidden>
          <CardImage card={preview.item.card} name={preview.item.name} size="normal" eager lang={preview.item.entry.language} />
        </div>
      )}
      {z && <CardZoom card={z.card} name={z.name} lang={z.entry.language} caption={planStatus(z, planInfo) ? ` · ${planStatus(z, planInfo)!.title}` : undefined} onClose={zoom.close} />}
    </div>
  );
}

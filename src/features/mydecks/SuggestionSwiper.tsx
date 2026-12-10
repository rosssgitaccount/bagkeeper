import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import type { CachedCard } from '../../db/types';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { Icon } from '../../components/Icon';
import { undoLast } from '../../db/write';
import type { EdhrecCard } from '../../decks/edhrec';
import { deckStats, type DeckRow } from '../../decks/stats';
import { formatMoney, unitPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { useDeviceState } from './CubeGrid';

export interface Suggestion {
  card: EdhrecCard;
  /** Your copies (none for a card to buy). */
  copies: SearchItem[];
  /** For a card you don't own: a printing, for its picture and price. */
  printing?: CachedCard;
  /** For a card to buy: decks your copies are in. */
  inDecks?: string[];
}

/** What's still to buy for the deck: its planned cards you don't have a copy for. */
export interface BuyTotal {
  count: number;
  cost: number;
}

type Shape = 'type' | 'curve';
type Kind = 'creature' | 'spell' | 'land';

const typeLine = (c?: CachedCard) => c?.card_faces?.[0]?.type_line ?? c?.type_line ?? '';
const kindOf = (c?: CachedCard): Kind => (/\bLand\b/.test(typeLine(c)) ? 'land' : /\bCreature\b/.test(typeLine(c)) ? 'creature' : 'spell');
const mvSlot = (c?: CachedCard) => Math.min(7, Math.max(0, Math.round(c?.cmc ?? 0)));
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Past this far (px), a drag counts as a swipe. */
const SWIPE = 70;

/**
 * Building a deck from its suggestions one card at a time: swipe (or ← →) through them, swipe up (or ↑,
 * or Add) to plan one for the deck. A thin bar on top shows the deck as it grows: creatures / other
 * spells / lands, or the mana curve, with the average mana value; the card on screen is marked where it
 * would go.
 */
export function SuggestionSwiper({
  items,
  startIndex,
  rows,
  format,
  onPlan,
  onTake,
  onUnplan,
  onClose,
  mode = 'owned',
  buy,
}: {
  items: Suggestion[];
  startIndex: number;
  /** The deck and its plan, live (it grows as you add). */
  rows: DeckRow[];
  format?: string;
  onPlan: (s: Suggestion) => Promise<void>;
  onTake: (s: Suggestion) => Promise<void>;
  /** Takes a card added here back off the plan. */
  onUnplan: (name: string) => Promise<void>;
  onClose: () => void;
  /** owned: cards in your collection; buy: cards you don't have, added to the deck's buy list. */
  mode?: 'owned' | 'buy';
  buy: BuyTotal;
}) {
  const navigate = useNavigate();
  const { settings } = useCollection();
  const [index, setIndex] = useState(Math.min(startIndex, items.length - 1));
  const [added, setAdded] = useState<Map<string, 'planned' | 'taken'>>(new Map());
  /** The card moved into the deck last ("Take now" is undone with the undo history, so only the latest). */
  const [lastTaken, setLastTaken] = useState<string | null>(null);
  const [shape, setShape] = useDeviceState<Shape>('swipe.shape', () => 'type');
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const [fly, setFly] = useState<'up' | 'left' | 'right' | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  /** The latest drag (the pointer can be let go before React has drawn the last move). */
  const last = useRef<{ dx: number; dy: number } | null>(null);
  const busy = useRef(false);

  const s = items[index];
  const best = s?.copies[0];
  const card = best?.card ?? s?.printing;
  const price = unitPrice(card, best?.entry.finish ?? 'nonfoil', settings);
  const buying = mode === 'buy';
  /** What the cards added here came to (for cards to buy). */
  const [spent, setSpent] = useState<Map<string, number>>(new Map());
  const done = s ? added.get(s.card.name) : undefined;

  const go = (i: number, dir?: 'left' | 'right') => {
    if (i < 0 || i >= items.length) return;
    if (dir) {
      setFly(dir);
      window.setTimeout(() => {
        setFly(null);
        setIndex(i);
      }, 140);
    } else setIndex(i);
  };

  const add = async (take = false) => {
    if (!s || !card || busy.current) return;
    if (take && !best) return;
    if (done) return go(index + 1, 'left');
    busy.current = true;
    setFly('up');
    try {
      await (take ? onTake(s) : onPlan(s));
      setAdded((m) => new Map(m).set(s.card.name, take ? 'taken' : 'planned'));
      if (buying) setSpent((m) => new Map(m).set(s.card.name, price ?? 0));
      setLastTaken(take ? s.card.name : null);
      navigator.vibrate?.(12);
    } finally {
      window.setTimeout(() => {
        setFly(null);
        busy.current = false;
        if (index < items.length - 1) setIndex(index + 1);
      }, 180);
    }
  };

  const undo = async () => {
    if (!s || !done) return;
    if (done === 'planned') await onUnplan(s.card.name);
    else if (lastTaken === s.card.name) {
      await undoLast();
      setLastTaken(null);
    } else return;
    setAdded((m) => {
      const n = new Map(m);
      n.delete(s.card.name);
      return n;
    });
    setSpent((m) => {
      const n = new Map(m);
      n.delete(s.card.name);
      return n;
    });
  };
  const spentTotal = [...spent.values()].reduce((a, b) => a + b, 0);
  const money = (n: number | null) => formatMoney(n, settings.currency);

  // Keys: ← → to move, ↑ or A to add, Esc to close.
  const keys = useRef({ go, add, onClose, index });
  keys.current = { go, add, onClose, index };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      const k = keys.current;
      if (e.key === 'ArrowRight') k.go(k.index + 1, 'left');
      else if (e.key === 'ArrowLeft') k.go(k.index - 1, 'right');
      else if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'a') void k.add();
      else if (e.key === 'Escape') k.onClose();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* not capturable: moves still arrive while over the card area */
    }
    last.current = { dx: 0, dy: 0 };
    setDrag(last.current);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    last.current = { dx: e.clientX - start.current.x, dy: e.clientY - start.current.y };
    setDrag(last.current);
  };
  const onUp = (e: React.PointerEvent) => {
    // A cancelled gesture (the browser took it over) isn't a swipe: its position is meaningless.
    if (e.type === 'pointercancel') {
      last.current = null;
      start.current = null;
      setDrag(null);
      return;
    }
    if (start.current && start.current.id === e.pointerId) last.current = { dx: e.clientX - start.current.x, dy: e.clientY - start.current.y };
    const d = last.current;
    last.current = null;
    start.current = null;
    setDrag(null);
    if (!d) return;
    if (d.dy < -SWIPE && Math.abs(d.dy) > Math.abs(d.dx)) void add();
    else if (d.dx < -SWIPE) go(index + 1, 'left');
    else if (d.dx > SWIPE) go(index - 1, 'right');
  };

  const intent = drag ? (drag.dy < -SWIPE / 2 && Math.abs(drag.dy) > Math.abs(drag.dx) ? 'add' : Math.abs(drag.dx) > SWIPE / 2 ? 'move' : null) : null;
  const transform = fly === 'up' ? 'translateY(-110vh) rotate(-4deg)' : fly === 'left' ? 'translateX(-60vw) rotate(-8deg)' : fly === 'right' ? 'translateX(60vw) rotate(8deg)' : drag ? `translate(${drag.dx}px, ${Math.min(drag.dy, 40)}px) rotate(${drag.dx / 25}deg)` : undefined;

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={buying ? 'Swipe through cards to buy' : 'Swipe through suggestions'}>
      <div className="flex items-center gap-2 border-b border-line px-2 py-1 pt-safe">
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
        <div className="min-w-0 flex-1 truncate text-sm text-muted">
          {buying ? 'Cards to buy' : 'Suggestions'}
          {added.size ? ` · ${added.size} added` : ''}
        </div>
        {(buying || buy.count > 0) && (
          <div className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs tabular-nums" title="The deck's planned cards you don't have a copy for, at today's prices" aria-live="polite">
            To buy <b className="text-ink">{money(buy.cost)}</b>
            <span className="text-muted"> · {buy.count}</span>
          </div>
        )}
        <div className="px-2 font-mono text-sm tabular-nums" aria-live="polite">
          {index + 1} / {items.length}
        </div>
      </div>
      <div className="lg:hidden">
        <DeckBar rows={rows} format={format} shape={shape} onShape={setShape} current={done ? undefined : card} />
      </div>

      <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 touch-none select-none flex-col items-center justify-center overflow-hidden px-4 py-3" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDragStart={(e) => e.preventDefault()}>
        {s && (
          <>
            <div
              key={index}
              className={`relative w-full max-w-[min(100%,calc((100dvh-20rem)*488/680),22rem)] ${drag ? '' : 'transition-transform duration-150 ease-out'}`}
              style={{ transform }}
            >
              <CardImage card={card} name={s.card.name} size="normal" eager lang={best?.entry.language} className={done ? 'opacity-60' : ''} />
              {intent === 'add' && !done && <span className="absolute inset-x-0 top-3 mx-auto w-fit rounded-full bg-ok px-3 py-1 text-sm font-bold text-black shadow">{buying ? `Buy it · ${money(price)}` : 'Add to deck'}</span>}
              {done && <span className="absolute inset-x-0 top-3 mx-auto w-fit rounded-full bg-ok px-3 py-1 text-sm font-bold text-black shadow">✓ {done === 'taken' ? 'Moved into the deck' : buying ? 'On the buy list' : 'Planned'}</span>}
            </div>
            <div className="mt-3 w-full max-w-md text-center">
              <div className="truncate text-lg font-semibold">{s.card.name}</div>
              <div className="truncate text-xs text-muted">
                {s.card.category} · in {pct(s.card.inclusion)} of decks{s.card.synergy > 0.01 ? ` · +${pct(s.card.synergy)} synergy` : ''}
                {buying ? '' : ` · ${money(price)}`}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1">
                {best ? (
                  <>
                    {best.entry.locationType === 'bag' ? <BagLabel size="sm" label={best.locationLabel} /> : <LocationChip label={best.locationLabel} />}
                    {s.copies.length > 1 && <span className="text-xs text-muted">+{s.copies.length - 1} more</span>}
                  </>
                ) : (
                  <>
                    <span className="text-base font-semibold tabular-nums">{price != null ? money(price) : 'No price'}</span>
                    <span className="text-xs text-muted">{s.inDecks?.length ? `· yours are in ${s.inDecks.join(', ')}` : '· not in your collection'}</span>
                  </>
                )}
                {card && (
                  <button
                    className="ml-1 text-xs text-accent underline"
                    onClick={() => {
                      onClose();
                      navigate(`/card/${card.id}`);
                    }}
                  >
                    Card page
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="border-t border-line px-3 py-2 pb-safe">
        <div className="mx-auto flex max-w-md items-center gap-2">
          <button className="icon-btn h-12 w-12 border border-line" onClick={() => go(index - 1, 'right')} disabled={index <= 0} aria-label="Previous card">
            <Icon name="back" />
          </button>
          {done ? (
            <button className="btn h-12 flex-1" onClick={undo} disabled={done === 'taken' && lastTaken !== s?.card.name}>
              <Icon name="undo" size={18} /> {done === 'planned' ? 'Take it off the plan' : 'Undo'}
            </button>
          ) : (
            <>
              <button
                className="btn btn-primary h-12 flex-1 text-base"
                onClick={() => add()}
                disabled={!card}
                title={buying ? "Plan it for the deck: it goes on the deck's buy list (and your wishlist). Swipe up or press ↑" : 'Plan it for the deck (it stays in its bag until you pull the deck out). Swipe up or press ↑'}
              >
                <Icon name="plus" size={20} /> {buying ? 'Buy list' : 'Add'}
              </button>
              {best && (
                <button className="btn btn-ghost h-12 px-3 text-sm" onClick={() => add(true)} title={`Move it from ${best.locationLabel} into the deck now`}>
                  Take now
                </button>
              )}
            </>
          )}
          <button className="icon-btn h-12 w-12 border border-line" onClick={() => go(index + 1, 'left')} disabled={index >= items.length - 1} aria-label="Next card">
            <Icon name="next" />
          </button>
        </div>
        <p className="mt-1 text-center text-[11px] text-muted">
          <span className="sm:hidden">{buying && spent.size ? `Added ${money(spentTotal)} this time · ` : ''}Swipe up to add · left / right for the next one</span>
          <span className="hidden sm:inline">↑ or A adds · ← → move · drag the card up to add</span>
        </p>
      </div>
      </div>
      <aside className="hidden w-[22rem] shrink-0 overflow-y-auto border-l border-line bg-surface lg:block" aria-label="The deck so far">
        <DeckPanel
          rows={rows}
          format={format}
          current={done ? undefined : card}
          added={items.filter((x) => added.has(x.card.name)).map((x) => ({ name: x.card.name, how: added.get(x.card.name)!, at: items.indexOf(x), price: spent.get(x.card.name) }))}
          buy={buy}
          buying={buying}
          spent={spentTotal}
          onJump={(i) => go(i)}
        />
      </aside>
      </div>
    </div>,
    document.body,
  );
}

const KIND: { key: Kind; label: string; color: string }[] = [
  { key: 'creature', label: 'creatures', color: 'bg-emerald-500' },
  { key: 'spell', label: 'other spells', color: 'bg-sky-500' },
  { key: 'land', label: 'lands', color: 'bg-amber-500' },
];

/** The deck's shape in one thin bar: card types or the curve (tap to switch), the count and the average mana value. */
function DeckBar({ rows, format, shape, onShape, current }: { rows: DeckRow[]; format?: string; shape: Shape; onShape: (s: Shape) => void; current?: CachedCard }) {
  const stats = useMemo(() => deckStats(rows, format), [rows, format]);
  const kinds = useMemo(() => {
    const k: Record<Kind, number> = { creature: 0, spell: 0, land: 0 };
    for (const r of rows) if (r.card && r.quantity > 0) k[kindOf(r.card)] += r.quantity;
    return k;
  }, [rows]);
  const target = stats.target ?? Math.max(60, stats.total);
  const curKind = current ? kindOf(current) : undefined;
  const curSlot = current && curKind !== 'land' ? mvSlot(current) : undefined;
  const maxCol = Math.max(1, ...stats.curve.map(([a, b], i) => a + b + (i === curSlot ? 1 : 0)));
  return (
    <button className="block w-full border-b border-line px-3 py-1.5 text-left" onClick={() => onShape(shape === 'type' ? 'curve' : 'type')} aria-label={`Deck: ${stats.total} cards. Showing ${shape === 'type' ? 'card types' : 'the mana curve'}; tap to switch`}>
      <div className="mb-1 flex items-baseline gap-2 text-[11px] text-muted">
        <span className="font-semibold text-ink tabular-nums">
          {stats.total}
          {stats.target ? ` / ${stats.target}` : ''} cards
        </span>
        <span className="tabular-nums">avg mana value {stats.avgMv.toFixed(2)}</span>
        <span className="flex-1" />
        <span className="rounded border border-line px-1.5">{shape === 'type' ? 'Types' : 'Curve'} ⇄</span>
      </div>
      {shape === 'type' ? (
        <>
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-raised">
            {KIND.map((k) => (
              <span key={k.key} className={`${k.color} h-full transition-all ${curKind === k.key ? 'brightness-125' : ''}`} style={{ width: `${(kinds[k.key] / target) * 100}%` }} />
            ))}
            {curKind && <span className={`h-full animate-pulse ${KIND.find((k) => k.key === curKind)!.color} opacity-50`} style={{ width: `${(1 / target) * 100}%` }} />}
          </div>
          <div className="mt-0.5 flex gap-3 text-[11px] tabular-nums text-muted">
            {KIND.map((k) => (
              <span key={k.key} className={curKind === k.key ? 'font-semibold text-ink' : ''}>
                <span className={`mr-1 inline-block h-2 w-2 rounded-full ${k.color}`} />
                {kinds[k.key]} {k.label}
                {curKind === k.key ? ' +1' : ''}
              </span>
            ))}
          </div>
        </>
      ) : (
        <div className="flex h-9 items-end gap-1">
          {stats.curve.map(([a, b], i) => {
            const n = a + b;
            const here = i === curSlot;
            return (
              <div key={i} className="flex flex-1 flex-col items-center justify-end gap-px">
                <div className="flex w-full flex-col justify-end" style={{ height: 24 }}>
                  {here && <div className="w-full animate-pulse rounded-t-sm bg-accent/50" style={{ height: `${(1 / maxCol) * 100}%` }} />}
                  <div className={`w-full ${here ? '' : 'rounded-t-sm'} bg-accent`} style={{ height: `${(n / maxCol) * 100}%` }} />
                </div>
                <span className={`text-[10px] leading-none tabular-nums ${here ? 'font-bold text-ink' : 'text-muted'}`}>
                  {i === 7 ? '7+' : i}
                  <span className="sr-only"> mana: {n}</span>
                </span>
              </div>
            );
          })}
          <div className="ml-1 flex flex-col items-end text-[10px] leading-tight text-muted">
            <span className="tabular-nums">{stats.lands} lands</span>
            {curKind === 'land' && <span className="font-semibold text-ink">+1</span>}
          </div>
        </div>
      )}
    </button>
  );
}

const COLORS: { key: string; label: string; dot: string }[] = [
  { key: 'W', label: 'White', dot: 'bg-amber-100' },
  { key: 'U', label: 'Blue', dot: 'bg-sky-500' },
  { key: 'B', label: 'Black', dot: 'bg-zinc-600' },
  { key: 'R', label: 'Red', dot: 'bg-red-500' },
  { key: 'G', label: 'Green', dot: 'bg-emerald-600' },
  { key: 'M', label: 'Multicolor', dot: 'bg-yellow-500' },
  { key: 'C', label: 'Colorless', dot: 'bg-zinc-400' },
];

/** What decks of a size usually run for lands (a rule of thumb, to read the type split against). */
function landGuide(target?: number): [number, number] | null {
  if (target === 100) return [35, 38];
  if (target === 60) return [22, 25];
  return null;
}

/** On a computer, next to the card: the whole deck as it grows. */
function DeckPanel({
  rows,
  format,
  current,
  added,
  onJump,
  buy,
  buying,
  spent,
}: {
  rows: DeckRow[];
  format?: string;
  current?: CachedCard;
  added: { name: string; how: 'planned' | 'taken'; at: number; price?: number }[];
  onJump: (i: number) => void;
  buy: BuyTotal;
  buying: boolean;
  spent: number;
}) {
  const { settings } = useCollection();
  const stats = useMemo(() => deckStats(rows, format), [rows, format]);
  const kinds = useMemo(() => {
    const k: Record<Kind, number> = { creature: 0, spell: 0, land: 0 };
    for (const r of rows) if (r.card && r.quantity > 0) k[kindOf(r.card)] += r.quantity;
    return k;
  }, [rows]);
  const curKind = current ? kindOf(current) : undefined;
  const curSlot = current && curKind !== 'land' ? mvSlot(current) : undefined;
  const maxCol = Math.max(1, ...stats.curve.map(([a, b], i) => a + b + (i === curSlot ? 1 : 0)));
  const maxKind = Math.max(1, ...Object.values(kinds));
  const guide = landGuide(stats.target);
  const left = stats.target ? stats.target - stats.total : null;
  const colorTotal = Object.values(stats.colors).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="flex flex-col gap-5 p-4 text-sm">
      <div>
        <div className="flex items-baseline justify-between">
          <span className="text-2xl font-bold tabular-nums">
            {stats.total}
            {stats.target ? <span className="text-base font-normal text-muted"> / {stats.target}</span> : null}
          </span>
          <span className="text-muted">{left !== null && left > 0 ? `${left} to go` : left === 0 ? 'Full' : left !== null ? `${-left} too many` : 'cards'}</span>
        </div>
        {stats.target && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.min(100, (stats.total / stats.target) * 100)}%` }} />
          </div>
        )}
        <div className="mt-1 text-xs text-muted">
          {stats.planned} planned · average mana value <b className="text-ink">{stats.avgMv.toFixed(2)}</b>
        </div>
      </div>

      {(buying || buy.count > 0) && (
        <section className="rounded-lg border border-line p-3">
          <div className="flex items-baseline justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">To buy</h3>
            <span className="text-xl font-bold tabular-nums">{formatMoney(buy.cost, settings.currency)}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {buy.count} {buy.count === 1 ? 'card' : 'cards'} planned for the deck that you don't have a copy for
            {spent > 0 ? `; ${formatMoney(spent, settings.currency)} of it added just now` : ''}. They're on your wishlist too.
          </p>
        </section>
      )}

      <section>
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Card types</h3>
        {KIND.map((k) => (
          <div key={k.key} className="mb-1 flex items-center gap-2">
            <span className={`w-24 shrink-0 ${curKind === k.key ? 'font-semibold' : ''}`}>{k.label[0].toUpperCase() + k.label.slice(1)}</span>
            <div className="h-3 flex-1 overflow-hidden rounded bg-raised">
              <div className={`h-full ${k.color} transition-all`} style={{ width: `${(kinds[k.key] / maxKind) * 100}%` }} />
            </div>
            <span className="w-12 shrink-0 text-right tabular-nums">
              {kinds[k.key]}
              {curKind === k.key && <span className="text-ok"> +1</span>}
            </span>
          </div>
        ))}
        {guide && (
          <p className={`mt-1 text-xs ${kinds.land < guide[0] && stats.total > stats.target! * 0.8 ? 'text-warn' : 'text-muted'}`}>
            Decks this size usually run {guide[0]}–{guide[1]} lands{kinds.land < guide[0] ? ` (${guide[0] - kinds.land} more to reach that)` : ''}.
          </p>
        )}
      </section>

      <section>
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Mana curve (non-land)</h3>
        <div className="flex h-28 items-end gap-1.5">
          {stats.curve.map(([a, b], i) => {
            const here = i === curSlot;
            return (
              <div key={i} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-[11px] tabular-nums text-muted">{a + b || ''}</span>
                <div className="flex w-full flex-col justify-end" style={{ height: 72 }}>
                  {here && <div className="w-full animate-pulse rounded-t bg-ok/60" style={{ height: `${(1 / maxCol) * 100}%` }} />}
                  {b > 0 && <div className={`w-full bg-accent/50 ${here ? '' : 'rounded-t'}`} style={{ height: `${(b / maxCol) * 100}%` }} title={`${b} planned`} />}
                  <div className={`w-full bg-accent ${here || b ? '' : 'rounded-t'}`} style={{ height: `${(a / maxCol) * 100}%` }} title={`${a} in the deck`} />
                </div>
                <span className={`text-xs tabular-nums ${here ? 'font-bold' : 'text-muted'}`}>{i === 7 ? '7+' : i}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-muted">Lighter: planned, not pulled in yet{curSlot !== undefined ? '. Green: the card on screen.' : '.'}</p>
      </section>

      <section>
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Colors (non-land)</h3>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-raised">
          {COLORS.map((c) => (stats.colors[c.key] ? <span key={c.key} className={`${c.dot} h-full`} style={{ width: `${(stats.colors[c.key] / colorTotal) * 100}%` }} title={`${c.label}: ${stats.colors[c.key]}`} /> : null))}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
          {COLORS.filter((c) => stats.colors[c.key]).map((c) => (
            <span key={c.key} className="tabular-nums">
              <span className={`mr-1 inline-block h-2 w-2 rounded-full ${c.dot}`} />
              {c.label} {stats.colors[c.key]}
            </span>
          ))}
        </div>
      </section>

      {stats.warnings.length > 0 && (
        <section className="rounded-lg border border-warn/40 bg-warn/10 p-2 text-xs text-warn">
          {stats.warnings.map((w) => (
            <p key={w}>⚠ {w}</p>
          ))}
        </section>
      )}

      <section>
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Added this time · {added.length}</h3>
        {added.length ? (
          <ul className="flex flex-col gap-0.5">
            {added.map((a) => (
              <li key={a.name}>
                <button className="w-full truncate rounded px-1 py-0.5 text-left hover:bg-raised" onClick={() => onJump(a.at)}>
                  <span className="text-ok">✓</span> {a.name}
                  {a.how === 'taken' && <span className="text-xs text-muted"> · moved in</span>}
                  {a.price !== undefined && <span className="text-xs tabular-nums text-muted"> · {formatMoney(a.price, settings.currency)}</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted">Press Add (or ↑) on the cards you want.</p>
        )}
      </section>
    </div>
  );
}

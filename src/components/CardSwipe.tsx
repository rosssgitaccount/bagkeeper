import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCollection } from '../db/hooks';
import type { CachedCard, Finish } from '../db/types';
import { FINISH_LABEL, formatMoney, unitPrice } from '../lib/format';
import { BagLabel, LocationChip } from './BagLabel';
import { CardImage } from './CardImage';
import { Carousel } from './Carousel';
import { Icon } from './Icon';

// Swiping through cards on a phone or tablet: tap a card in any list or grid marked `data-swipe` and
// it opens big, and you swipe to the next one in that list (instead of going to the card's page).
// Lists only show the cards on screen when they're long (Browse, Search): those give the whole list
// with useSwipeList. Everything else is read from the card links in the list.

export interface SwipeCard {
  /** Scryfall id of the printing. */
  id: string;
  card?: CachedCard;
  name?: string;
  lang?: string;
  finish?: Finish;
}

const lists = new Map<string, SwipeCard[]>();
const known = new Map<string, CachedCard>();

/** The whole list for a `data-swipe={key}` container that only shows the cards on screen. */
export function useSwipeList(key: string, items: SwipeCard[]) {
  useEffect(() => {
    lists.set(key, items);
    return () => void (lists.get(key) === items && lists.delete(key));
  }, [key, items]);
}

/** Cards a list shows that may not be in your collection's card cache (a set's checklist, …). */
export function useSwipeCards(cards: CachedCard[] | null | undefined) {
  useEffect(() => {
    for (const c of cards ?? []) known.set(c.id, c);
  }, [cards]);
}

/** Phones and tablets: no mouse to hover with. */
export const isTouchDevice = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;

const CARD_LINK = /#\/card\/([0-9a-f-]{36})/i;
const idOf = (el: Element): string | null => (el as HTMLElement).dataset.swipeId ?? el.getAttribute('href')?.match(CARD_LINK)?.[1] ?? null;
const TARGETS = 'a[href*="#/card/"], [data-swipe-id]';

/** Mounted once: opens the swipe viewer when a card in a `data-swipe` list is tapped on a touch screen. */
export function CardSwipeHost() {
  const [open, setOpen] = useState<{ items: SwipeCard[]; index: number; title: string } | null>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!isTouchDevice() || e.defaultPrevented || e.button !== 0) return;
      const target = (e.target as Element | null)?.closest?.(TARGETS);
      const box = target?.closest('[data-swipe]') as HTMLElement | null;
      if (!target || !box) return;
      // Buttons and form fields inside a card's row keep doing their own thing.
      if ((e.target as Element).closest('button, input, select, textarea, label') && !(e.target as Element).closest('[data-swipe-id]')) return;
      const id = idOf(target);
      if (!id) return;
      let items = lists.get(box.dataset.swipe ?? '');
      if (!items) {
        items = [];
        for (const el of box.querySelectorAll(TARGETS)) {
          const i = idOf(el);
          // A row often links its picture and its name: one slide per card.
          if (i && items[items.length - 1]?.id !== i) items.push({ id: i, lang: (el as HTMLElement).dataset.swipeLang });
        }
      }
      const index = Math.max(0, items.findIndex((x) => x.id === id));
      if (!items.length) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen({ items, index, title: box.dataset.swipeTitle ?? '' });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  if (!open) return null;
  return (
    <Carousel
      items={open.items}
      startIndex={open.index}
      onClose={() => setOpen(null)}
      getKey={(c) => c.id}
      title={open.title || `${open.items.length} cards`}
      renderSlide={(c) => <SwipeSlide item={c} onOpen={() => setOpen(null)} />}
    />
  );
}

/** One card, big: its picture (flip a double-faced one), set, price, where your copies of it are, and a way to its page. */
function SwipeSlide({ item, onOpen }: { item: SwipeCard; onOpen: () => void }) {
  const { cards, index, settings } = useCollection();
  const navigate = useNavigate();
  const [face, setFace] = useState(0);
  const card = item.card ?? cards.get(item.id) ?? known.get(item.id);
  const name = card?.name ?? item.name ?? 'Card';
  const copies = useMemo(() => index.items.filter((i) => i.entry.scryfallId === item.id && i.entry.locationType !== 'wish'), [index, item.id]);
  const total = copies.reduce((s, i) => s + i.entry.quantity, 0);
  const finish = item.finish ?? copies[0]?.entry.finish ?? 'nonfoil';
  const price = unitPrice(card, finish, settings) ?? (finish === 'nonfoil' ? unitPrice(card, 'foil', settings) : undefined);
  const where = useMemo(() => {
    const m = new Map<string, { label: string; bag: boolean; q: number }>();
    for (const i of copies) {
      const k = `${i.entry.locationType}:${i.entry.locationId}`;
      const w = m.get(k) ?? { label: i.locationLabel, bag: i.entry.locationType === 'bag', q: 0 };
      w.q += i.entry.quantity;
      m.set(k, w);
    }
    return [...m.values()];
  }, [copies]);
  const dfc = !!card?.card_faces?.[1]?.image_uris;
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-4">
      <div className="relative w-full max-w-[min(100%,58dvh)]">
        <CardImage card={card} name={name} face={face} size="normal" eager lang={item.lang ?? copies[0]?.entry.language} />
        {dfc && (
          <button className="btn btn-sm absolute bottom-2 right-2 bg-black/70 text-white" onClick={() => setFace(face ? 0 : 1)} aria-label="Turn the card over">
            <Icon name="flip" size={16} /> Turn over
          </button>
        )}
      </div>
      <div className="w-full text-center">
        <div className="text-lg font-semibold">{name}</div>
        {card && (
          <div className="mt-0.5 text-xs text-muted">
            {card.set_name} · #{card.collector_number}
            {price !== undefined && <> · {formatMoney(price, settings.currency)}</>}
            {finish !== 'nonfoil' && <> · {FINISH_LABEL[finish]}</>}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-sm">
          {total ? (
            <>
              <span className="text-muted">You have {total}:</span>
              {where.map((w) => (w.bag ? <BagLabel key={w.label} size="sm" label={`${w.label}${w.q > 1 ? ` ×${w.q}` : ''}`} /> : <LocationChip key={w.label} label={`${w.label}${w.q > 1 ? ` ×${w.q}` : ''}`} />))}
            </>
          ) : (
            <span className="text-muted">You don't have this printing</span>
          )}
        </div>
        <button
          className="btn btn-sm mt-3"
          onClick={() => {
            onOpen();
            navigate(`/card/${item.id}`);
          }}
        >
          Open card page <Icon name="next" size={16} />
        </button>
      </div>
    </div>
  );
}

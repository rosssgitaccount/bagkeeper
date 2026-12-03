import { useEffect, useRef, useState } from 'react';
import type { CachedCard } from '../db/types';
import { CardImage } from './CardImage';

/** A card blown up over the page: Scryfall's big picture (both faces of a double-faced card). Click to close. */
export function CardZoom({ card, name, lang, caption, onClose }: { card?: CachedCard; name: string; lang?: string; caption?: React.ReactNode; onClose: () => void }) {
  const faces = card?.card_faces?.[1]?.image_uris ? [0, 1] : [0];
  return (
    <div className="fixed inset-0 z-[55] flex flex-col items-center justify-center gap-3 bg-black/85 p-3" role="dialog" aria-modal="true" aria-label={`${name}, blown up`} onClick={onClose}>
      <div className="flex justify-center gap-3">
        {faces.map((face) => (
          <div key={face} style={{ width: `min(${faces.length > 1 ? 46 : 94}vw, calc((100dvh - 5rem) * 488 / 680))` }}>
            <CardImage card={card} face={face} name={name} size="large" eager lang={lang} />
          </div>
        ))}
      </div>
      <div className="text-center text-sm text-white/90">
        <b>{name}</b>
        {caption}
        <span className="ml-2 hidden text-white/60 sm:inline">← → next card · Z or Esc to close</span>
      </div>
    </div>
  );
}

/**
 * The Z key for a list of cards on screen: Z blows up the card under the mouse (or focused), ← → go
 * through the list while it's up, Z / Esc put it back. Spread `hover(i)` on each card.
 */
export function useCardZoom(count: number, enabled = true) {
  const hovered = useRef<number | null>(null);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (at !== null) {
        if (k === 'z' || e.key === 'Escape' || e.key === ' ') {
          e.preventDefault();
          setAt(null);
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = at + (e.key === 'ArrowRight' ? 1 : -1);
          if (next >= 0 && next < count) setAt(next);
        }
      } else if (k === 'z' && hovered.current !== null && hovered.current < count) {
        e.preventDefault();
        setAt(hovered.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [at, count, enabled]);
  const hover = (i: number) => ({
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') hovered.current = i;
    },
    onPointerLeave: () => (hovered.current = null),
    onFocus: () => (hovered.current = i),
    onBlur: () => (hovered.current = null),
  });
  return { at, setAt, close: () => setAt(null), hover };
}

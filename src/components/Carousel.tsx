import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

/**
 * Full-screen swipeable carousel built on a native horizontal scroller with scroll-snap.
 * Only slides near the current one render their content, so thousands of results stay fast.
 * Arrow keys and Prev/Next buttons work on desktop.
 */
export function Carousel<T>({
  items,
  startIndex = 0,
  onClose,
  renderSlide,
  getKey,
  title,
}: {
  items: T[];
  startIndex?: number;
  onClose: () => void;
  renderSlide: (item: T, index: number) => ReactNode;
  getKey: (item: T) => string;
  title?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(Math.min(startIndex, Math.max(0, items.length - 1)));
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const go = useCallback(
    (i: number, smooth = true) => {
      const el = scroller.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(items.length - 1, i));
      el.scrollTo({ left: clamped * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
      setIndex(clamped);
    },
    [items.length],
  );

  useEffect(() => {
    go(startIndex, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(index + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(index - 1);
      } else if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [go, index]);

  useEffect(() => {
    const onResize = () => go(index, false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [go, index]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== index) setIndex(i);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={title ?? 'Flip through cards'}>
      <div className="flex items-center gap-2 border-b border-line px-2 py-1 pt-safe">
        <button className="icon-btn" aria-label="Close flip-through" onClick={onClose}>
          <Icon name="close" />
        </button>
        <div className="flex-1 truncate text-sm text-muted">{title}</div>
        <div className="px-2 font-mono text-sm tabular-nums" aria-live="polite">
          {items.length ? index + 1 : 0} / {items.length}
        </div>
      </div>
      <div ref={scroller} onScroll={onScroll} className="snap-x-mandatory flex flex-1 overflow-x-auto overflow-y-hidden" tabIndex={0} aria-roledescription="carousel">
        {items.map((item, i) => (
          <div key={getKey(item)} className="flex h-full w-full shrink-0 snap-center snap-always items-stretch justify-center overflow-y-auto" aria-roledescription="slide" aria-label={`${i + 1} of ${items.length}`}>
            {Math.abs(i - index) <= 2 ? renderSlide(item, i) : null}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 pb-safe">
        <button className="btn" onClick={() => go(index - 1)} disabled={index <= 0} aria-label="Previous card">
          <Icon name="back" /> Prev
        </button>
        <span className="hidden text-xs text-muted sm:inline">Swipe or use ← →</span>
        <button className="btn" onClick={() => go(index + 1)} disabled={index >= items.length - 1} aria-label="Next card">
          Next <Icon name="next" />
        </button>
      </div>
    </div>,
    document.body,
  );
}

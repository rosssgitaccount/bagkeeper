import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * Drag-to-reorder for a vertical list, with mouse, finger or pen (pointer events on a handle) and the
 * arrow keys. Rows carry `data-drag-id`; while dragging, `order` is the live order to render. Near the
 * top or bottom of the screen the page scrolls so long lists can be reordered end to end.
 * `onCommit` gets the new order once (on drop, or after each arrow key) when it changed.
 */
export function useDragOrder(ids: string[], onCommit: (order: string[]) => Promise<void> | void) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const listRef = useRef<HTMLElement | null>(null);
  const live = useRef<{ id: string; order: string[]; y: number; timer: number } | null>(null);
  const waitingFor = useRef<string | null>(null);

  // Keep showing the dropped order until the saved order comes back, so the list doesn't flash back.
  const key = ids.join('|');
  useEffect(() => {
    if (waitingFor.current !== null && !live.current) {
      waitingFor.current = null;
      setOrder(null);
    }
  }, [key]);
  useEffect(() => () => window.clearInterval(live.current?.timer), []);

  const placeAt = (y: number) => {
    const d = live.current;
    const list = listRef.current;
    if (!d || !list) return;
    const rows = [...list.querySelectorAll<HTMLElement>('[data-drag-id]')].filter((r) => r.dataset.dragId !== d.id);
    let index = 0;
    for (const r of rows) {
      const box = r.getBoundingClientRect();
      if (box.top + box.height / 2 < y) index++;
    }
    const rest = d.order.filter((x) => x !== d.id);
    const next = [...rest.slice(0, index), d.id, ...rest.slice(index)];
    if (next.join('|') !== d.order.join('|')) {
      d.order = next;
      setOrder(next);
    }
  };

  const commit = async (next: string[]) => {
    if (next.join('|') === ids.join('|')) {
      setOrder(null);
      return;
    }
    waitingFor.current = next.join('|');
    setOrder(next);
    try {
      await onCommit(next);
    } catch {
      waitingFor.current = null;
      setOrder(null);
    }
    // Fallback in case the list doesn't change (e.g. nothing was written).
    window.setTimeout(() => {
      if (waitingFor.current === next.join('|') && !live.current) {
        waitingFor.current = null;
        setOrder(null);
      }
    }, 2000);
  };

  const end = () => {
    const d = live.current;
    if (!d) return;
    window.clearInterval(d.timer);
    live.current = null;
    setDragId(null);
    void commit(d.order);
  };

  const handleProps = (id: string) => ({
    'data-drag-handle': id,
    style: { touchAction: 'none' as const, cursor: dragId === id ? 'grabbing' : 'grab' },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const start = order ?? ids;
      // Scroll while held near the top or bottom edge of the screen.
      const timer = window.setInterval(() => {
        const d = live.current;
        if (!d) return;
        const edge = 80;
        const step = d.y < edge ? -Math.ceil((edge - d.y) / 6) : d.y > window.innerHeight - edge ? Math.ceil((d.y - (window.innerHeight - edge)) / 6) : 0;
        if (step) {
          window.scrollBy(0, step);
          placeAt(d.y);
        }
      }, 16);
      live.current = { id, order: [...start], y: e.clientY, timer };
      setDragId(id);
      setOrder([...start]);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (live.current?.id !== id) return;
      live.current.y = e.clientY;
      placeAt(e.clientY);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const cur = order ?? ids;
      const at = cur.indexOf(id);
      const to = e.key === 'ArrowUp' ? at - 1 : at + 1;
      if (at < 0 || to < 0 || to >= cur.length) return;
      const next = [...cur];
      next.splice(at, 1);
      next.splice(to, 0, id);
      void commit(next);
      // Keep focus on the moved row's handle.
      window.requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-drag-handle="${CSS.escape(id)}"]`)?.focus());
    },
  });

  return { order: order ?? ids, dragging: dragId, listRef, handleProps };
}

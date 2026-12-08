import { useRef } from 'react';

/** Press and hold (about half a second) on a touch screen: calls onLong(key). fired() says whether the click that follows should be ignored. */
export function useLongPress(onLong: (key: string) => void, ms = 450) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const firedAt = useRef(0);
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    bind: (key: string) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse') return;
        start.current = { x: e.clientX, y: e.clientY };
        cancel();
        timer.current = window.setTimeout(() => {
          timer.current = null;
          firedAt.current = Date.now();
          navigator.vibrate?.(15);
          onLong(key);
        }, ms);
      },
      // Scrolling isn't a press.
      onPointerMove: (e: React.PointerEvent) => {
        if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        if (timer.current !== null || Date.now() - firedAt.current < 800) e.preventDefault();
      },
    }),
    fired: () => Date.now() - firedAt.current < 800,
  };
}

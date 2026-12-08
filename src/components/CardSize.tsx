import { useEffect, useState } from 'react';
import { Icon } from './Icon';

// One card size for every picture grid (Browse, bags, sets, binders, …), kept on this device:
// bigger cards, fewer per row.

export const CARD_SIZES = [
  { label: 'Tiny', px: 76 },
  { label: 'Small', px: 100 },
  { label: 'Medium', px: 140 },
  { label: 'Large', px: 190 },
  { label: 'Huge', px: 250 },
  { label: 'Giant', px: 330 },
];
const KEY = 'bk:cards.size';
const DEFAULT = 1;
const listeners = new Set<(n: number) => void>();

function read(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return localStorage.getItem(KEY) !== null && Number.isInteger(n) && n >= 0 && n < CARD_SIZES.length ? n : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** The card size step for grids, shared by every screen on this device. */
export function useCardSize(): { step: number; px: number; setStep: (n: number) => void } {
  const [step, setLocal] = useState(read);
  useEffect(() => {
    listeners.add(setLocal);
    return () => void listeners.delete(setLocal);
  }, []);
  const setStep = (n: number) => {
    const v = Math.max(0, Math.min(CARD_SIZES.length - 1, n));
    try {
      localStorage.setItem(KEY, String(v));
    } catch {
      /* private mode */
    }
    listeners.forEach((l) => l(v));
  };
  return { step, px: CARD_SIZES[step].px, setStep };
}

/** Columns for a grid of cards at least px wide (one column on a narrow phone when they're big). */
export const cardColumns = (px: number) => `repeat(auto-fill, minmax(min(${px}px, 100%), 1fr))`;

/** − Card size + */
export function CardSizeControl({ className = '' }: { className?: string }) {
  const { step, setStep } = useCardSize();
  return (
    <div className={`flex items-center gap-0.5 ${className}`} role="group" aria-label="Card size">
      <button className="icon-btn h-9 w-9" aria-label="Smaller cards (more per row)" title="Smaller cards" disabled={step <= 0} onClick={() => setStep(step - 1)}>
        <Icon name="minus" size={16} />
      </button>
      <span className="w-14 text-center text-xs text-muted" aria-live="polite">
        {CARD_SIZES[step].label}
      </span>
      <button className="icon-btn h-9 w-9" aria-label="Bigger cards (fewer per row)" title="Bigger cards" disabled={step >= CARD_SIZES.length - 1} onClick={() => setStep(step + 1)}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

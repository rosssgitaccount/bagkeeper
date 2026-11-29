import { fillSegments, fillStatus, type Thresholds } from '../storage/health';
import type { SlotBag } from '../storage/model';

const STATUS_COLOR = {
  empty: 'bg-muted',
  low: 'bg-warn',
  ok: 'bg-ok',
  nearlyFull: 'bg-accent',
  full: 'bg-accent',
};

/** Fill bar: solid segment for cards in the bag, lighter segment for space reserved by pulled cards. */
export function FillBar({ bag, thresholds, className = '' }: { bag: Pick<SlotBag, 'physical' | 'reserved' | 'capacity'>; thresholds: Thresholds; className?: string }) {
  const seg = fillSegments(bag);
  const status = fillStatus(bag, thresholds);
  return (
    <div className={`h-2 w-full overflow-hidden rounded-full bg-line/70 ${className}`} role="meter" aria-valuemin={0} aria-valuemax={bag.capacity} aria-valuenow={bag.physical + bag.reserved} aria-label="Bag fill">
      <div className="flex h-full">
        <div className={`h-full ${STATUS_COLOR[status]}`} style={{ width: `${seg.physical * 100}%` }} />
        <div className={`h-full ${STATUS_COLOR[status]} opacity-40`} style={{ width: `${seg.reserved * 100}%` }} title="Reserved for pulled cards" />
      </div>
    </div>
  );
}

export function ProgressBar({ value, max, label }: { value: number; max: number; label?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      {label && (
        <div className="mb-1 flex justify-between text-xs text-muted">
          <span>{label}</span>
          <span>
            {value}/{max}
          </span>
        </div>
      )}
      <div className="h-2 w-full overflow-hidden rounded-full bg-line/70" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
        <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return <span className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-accent ${className}`} aria-label="Loading" role="status" />;
}

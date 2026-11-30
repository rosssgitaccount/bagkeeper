import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { useToast } from '../../components/Toast';
import { useCollection } from '../../db/hooks';
import { bagOrder, followingBags, moveBagOverflow } from '../../db/repo';
import type { Bag } from '../../db/types';
import { undoLast } from '../../db/write';
import type { SearchItem } from '../../search/matcher';
import { planOverflow } from '../../storage/overflow';

/** "This bag is too full": keep the first N cards and move the rest out of the back. */
export function OverflowDialog({ bag, items, capacity, onClose }: { bag: Bag; items: SearchItem[]; capacity: number; onClose: () => void }) {
  const toast = useToast();
  const { labelOf } = useCollection();
  const stacks = useMemo(() => [...items].sort((a, b) => bagOrder(a.entry, b.entry)), [items]);
  const total = stacks.reduce((s, i) => s + i.entry.quantity, 0);
  const [keepText, setKeepText] = useState(String(Math.max(0, Math.min(total - 1, total > capacity ? capacity : total - 1))));
  const keep = Math.max(0, Math.min(total, Math.round(Number(keepText)) || 0));
  const [mode, setMode] = useState<'next' | 'inbox'>('next');
  const [keepFull, setKeepFull] = useState(true);
  const [setCapacity, setSetCapacity] = useState(false);
  const [targets, setTargets] = useState<{ id: string; free: number }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void followingBags(bag.id).then(setTargets);
  }, [bag.id]);

  const plan = useMemo(() => planOverflow(stacks.map((i) => ({ entryId: i.entry.id, quantity: i.entry.quantity })), keep, targets, mode), [stacks, keep, targets, mode]);
  const movingNames = useMemo(() => {
    let pos = 0;
    const out: string[] = [];
    for (const s of stacks) {
      pos += s.entry.quantity;
      if (pos > keep) out.push(s.name);
    }
    return out;
  }, [stacks, keep]);

  const go = async () => {
    setBusy(true);
    try {
      await moveBagOverflow(bag.id, keep, mode, { keepFull, setCapacity });
      toast.show({
        message: `✓ Moved ${plan.moving} card${plan.moving === 1 ? '' : 's'} out of ${labelOf(bag.id)}${keepFull ? '; it stays marked full' : ''}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${labelOf(bag.id)} is too full`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || plan.moving === 0} onClick={go}>
            Move {plan.moving} card{plan.moving === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <label className="flex flex-col gap-1 font-medium">
          How many cards fit in this bag?
          <input type="number" inputMode="numeric" className="input" min={0} max={total} value={keepText} onChange={(e) => setKeepText(e.target.value)} />
          <span className="text-xs font-normal text-muted">
            Counted from the front (card #1). It has {total} now; cards #{keep + 1}–#{total} come out of the back
            {movingNames.length ? `: ${movingNames.slice(0, 4).join(', ')}${movingNames.length > 4 ? '…' : ''}` : ''}.
          </span>
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">Where do they go?</legend>
          {(
            [
              ['next', 'The next bags with room', targets.length ? `Fills ${targets.slice(0, 3).map((t) => `${labelOf(t.id)} (${t.free} free)`).join(', ')}${targets.length > 3 ? ', …' : ''} in order; anything left goes to the Inbox.` : 'There are no open bags with room after this one, so they go to the Inbox.'],
              ['inbox', 'The Inbox', 'Bag them later with an import or a move.'],
            ] as const
          ).map(([v, label, hint]) => (
            <label key={v} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${mode === v ? 'border-accent bg-accent/10' : 'border-line'}`}>
              <input type="radio" name="overflow-dest" className="mt-0.5 h-5 w-5 accent-[rgb(var(--accent))]" checked={mode === v} onChange={() => setMode(v)} />
              <span>
                <span className="block font-medium">{label}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[rgb(var(--accent))]" checked={keepFull} onChange={(e) => setKeepFull(e.target.checked)} />
          <span>
            Keep this bag marked full
            <span className="block text-xs text-muted">Imports and moves skip it until you mark it open again.</span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[rgb(var(--accent))]" checked={setCapacity} onChange={(e) => setSetCapacity(e.target.checked)} />
          <span>
            Remember that this bag holds {keep} cards
            <span className="block text-xs text-muted">For bags with sleeved cards: its fill bar and low warnings use {keep} instead of {capacity}.</span>
          </span>
        </label>

        {plan.steps.length > 0 && (
          <div className="rounded-lg border border-line p-3">
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">What to do</div>
            <ol className="flex flex-col gap-1.5">
              {plan.steps.map((s, k) => (
                <li key={k} className="flex flex-wrap items-center gap-1.5">
                  Take cards #{s.fromPos}
                  {s.toPos > s.fromPos ? `–#${s.toPos}` : ''} ({s.toPos - s.fromPos + 1}) to the back of
                  {s.destType === 'bag' ? <BagLabel size="sm" label={labelOf(s.destId)} /> : <LocationChip label="Inbox" />}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </Dialog>
  );
}

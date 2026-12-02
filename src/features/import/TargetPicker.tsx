import { useMemo } from 'react';
import { useCollection, useMeta } from '../../db/hooks';
import { autoFill, firstOpenSlot, newBagPlan, nextFreePosition, singleBag } from '../../import/allocator';
import { recommendPlacement } from '../../storage/planner';
import { toSlotBoxes } from '../../storage/slots';
import type { AllocationPlan } from '../../storage/model';
import { BagPicker } from '../../components/BagPicker';
import { formatLabel } from '../../lib/labels';

export type ImportTarget =
  | { mode: 'recommended' }
  | { mode: 'autofill'; boxId: string; row: number; position: number }
  | { mode: 'bag'; bagId: string }
  | { mode: 'newbag'; boxId: string; row: number }
  | { mode: 'inbox' };

export const TARGET_LABEL: Record<ImportTarget['mode'], string> = {
  recommended: 'Recommended bags',
  autofill: 'Auto-fill bags',
  bag: 'Existing bag',
  newbag: 'New bag',
  inbox: 'Inbox',
};

/** Computes the allocation for a target. Returns undefined for the Inbox. */
export function usePlan(names: string[], target: ImportTarget, reserved?: Map<string, number>): { plan?: AllocationPlan; error?: string } {
  const { slots: allSlots, boxes, settings } = useCollection();
  // Room already promised (e.g. to cards joining their twins) isn't free for the rest of the stack.
  const slots = useMemo(() => (reserved?.size ? allSlots.map((s) => (reserved.has(s.id) ? { ...s, physical: s.physical + reserved.get(s.id)! } : s)) : allSlots), [allSlots, reserved]);
  const lastBagId = useMeta<string | undefined>('lastBagId', undefined);
  return useMemo(() => {
    if (!names.length || target.mode === 'inbox') return {};
    const opts = { defaultCapacity: settings.defaultCapacity, maxBagsPerRow: settings.maxBagsPerRow };
    const sboxes = toSlotBoxes(boxes);
    try {
      if (!boxes.length) return { error: 'Create a box first (Storage tab), or import to the Inbox.' };
      switch (target.mode) {
        case 'recommended':
          return { plan: recommendPlacement(names, slots, sboxes, { ...opts, lastBagId }) };
        case 'autofill':
          return { plan: autoFill(names, { boxId: target.boxId, row: target.row, position: target.position }, slots, sboxes, opts) };
        case 'bag': {
          const bag = slots.find((s) => s.id === target.bagId);
          return bag ? { plan: singleBag(names, bag) } : { error: 'Pick a bag.' };
        }
        case 'newbag': {
          const box = sboxes.find((b) => b.id === target.boxId);
          return box ? { plan: newBagPlan(names, box, target.row, slots, opts) } : { error: 'Pick a box.' };
        }
      }
    } catch (e) {
      return { error: (e as Error).message };
    }
    return {};
  }, [names, target, slots, boxes, settings.defaultCapacity, settings.maxBagsPerRow, lastBagId]);
}

export function defaultAutofillStart(slots: ReturnType<typeof useCollection>['slots'], boxes: ReturnType<typeof useCollection>['boxes']) {
  const open = firstOpenSlot(slots);
  if (open) return open;
  const box = [...boxes].sort((a, b) => a.number - b.number)[0];
  return box ? { boxId: box.id, row: 1, position: nextFreePosition(slots, box.id, 1) } : null;
}

export function TargetPicker({ target, onChange, hideInbox, title = 'Where do these cards go?' }: { target: ImportTarget; onChange: (t: ImportTarget) => void; hideInbox?: boolean; title?: string }) {
  const { boxes, slots, settings } = useCollection();
  const sortedBoxes = [...boxes].sort((a, b) => a.number - b.number);
  const firstBox = sortedBoxes[0];
  const modes: ImportTarget['mode'][] = hideInbox ? ['recommended', 'autofill', 'bag', 'newbag'] : ['recommended', 'autofill', 'bag', 'newbag', 'inbox'];
  const pick = (mode: ImportTarget['mode']) => {
    if (mode === target.mode) return;
    if (mode === 'autofill') {
      const start = defaultAutofillStart(slots, boxes);
      if (start) onChange({ mode, ...start });
    } else if (mode === 'newbag') {
      if (firstBox) onChange({ mode, boxId: firstBox.id, row: 1 });
    } else if (mode === 'bag') onChange({ mode, bagId: '' });
    else onChange({ mode } as ImportTarget);
  };
  const descr: Record<ImportTarget['mode'], string> = {
    recommended: 'Top off partly-filled bags first (best fit), reuse empty bags, then open new ones.',
    autofill: 'Fill bags in order from a starting position, creating new bags as needed.',
    bag: 'Put everything in one bag.',
    newbag: 'Open a new bag at the next free position of a row.',
    inbox: "Don't place them yet.",
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="section-title mb-2">{title}</legend>
      {modes.map((m) => (
        <div key={m} className={`rounded-lg border p-3 ${target.mode === m ? 'border-accent bg-accent/10' : 'border-line'}`}>
          <label className="flex cursor-pointer gap-3">
            <input type="radio" name="target" className="mt-1 h-4 w-4 accent-[rgb(var(--accent))]" checked={target.mode === m} onChange={() => pick(m)} disabled={m !== 'inbox' && !boxes.length} />
            <span className="min-w-0 flex-1">
              <span className="font-semibold">
                {TARGET_LABEL[m]}
                {m === 'recommended' && <span className="ml-2 rounded bg-accent/20 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-accent">default</span>}
              </span>
              <span className="block text-xs text-muted">{descr[m]}</span>
            </span>
          </label>
          <div className="pl-7">
            {target.mode === 'autofill' && m === 'autofill' && (
              <span className="mt-2 flex flex-wrap items-end gap-2">
                <BoxRowSelect boxId={target.boxId} row={target.row} onChange={(boxId, row) => onChange({ ...target, boxId, row })} />
                <label className="flex flex-col text-xs">
                  Start position
                  <input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    className="input w-24"
                    value={target.position}
                    onChange={(e) => onChange({ ...target, position: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </label>
                <span className="pb-3 font-mono text-sm font-bold">
                  starts at {formatLabel(settings.labelFormat, boxes.find((b) => b.id === target.boxId)?.number ?? 0, target.row, target.position)}
                </span>
              </span>
            )}
            {target.mode === 'bag' && m === 'bag' && (
              <span className="mt-2 block">
                <BagPicker includeInbox={false} value={target.bagId ? { type: 'bag', id: target.bagId } : null} onChange={(v) => onChange({ mode: 'bag', bagId: v?.id ?? '' })} />
              </span>
            )}
            {target.mode === 'newbag' && m === 'newbag' && (
              <span className="mt-2 flex flex-wrap items-end gap-2">
                <BoxRowSelect boxId={target.boxId} row={target.row} onChange={(boxId, row) => onChange({ mode: 'newbag', boxId, row })} />
              </span>
            )}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

export function BoxRowSelect({ boxId, row, onChange }: { boxId: string; row: number; onChange: (boxId: string, row: number) => void }) {
  const { boxes } = useCollection();
  const sorted = [...boxes].sort((a, b) => a.number - b.number);
  const box = boxes.find((b) => b.id === boxId);
  return (
    <>
      <label className="flex flex-col text-xs">
        Box
        <select className="select" value={boxId} onChange={(e) => onChange(e.target.value, 1)}>
          {sorted.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} (B{b.number})
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col text-xs">
        Row
        <select className="select" value={row} onChange={(e) => onChange(boxId, Number(e.target.value))}>
          {Array.from({ length: box?.rows ?? 1 }, (_, i) => i + 1).map((r) => (
            <option key={r} value={r}>
              Row {r}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

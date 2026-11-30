import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import type { BinderDef, BinderSort } from '../../db/types';
import { BINDER_SORTS } from '../../storage/binderPages';
import { deleteBinder, saveBinder } from '../../storage/binders';
import { rearrangeBinder } from '../../db/repo';
import { BinderTypeChoice } from './BinderPages';

const PRESETS: [number, number][] = [
  [2, 1],
  [2, 2],
  [3, 3],
  [4, 3],
  [4, 4],
  [5, 4],
];

function clampSize(n: number): number {
  return Math.max(1, Math.min(10, Math.round(n) || 1));
}

/** New binder / Binder setup: name, pockets across × down, ring or fixed, sheets, sort. */
export function BinderDialog({ binder, isNew, onClose, onDeleted }: { binder: BinderDef; isNew?: boolean; onClose: () => void; onDeleted?: () => void }) {
  const toast = useToast();
  const [b, setB] = useState<BinderDef>(binder);
  const [error, setError] = useState('');
  const set = (patch: Partial<BinderDef>) => setB((x) => ({ ...x, ...patch }));
  const per = b.cols * b.rows;
  // Pocket positions only mean something for one pocket layout, so changing it lays the binder out again.
  const pocketsChanged = !isNew && (b.cols !== binder.cols || b.rows !== binder.rows || b.stackCopies !== binder.stackCopies);
  const planChanged = !isNew && b.type === 'fixed' && b.plan && (b.sheets !== binder.sheets || b.sort !== binder.sort);

  const save = async () => {
    if (!b.name.trim()) return setError('Give the binder a name.');
    if (!b.type) return setError('Pick the kind of binder.');
    await saveBinder({ ...b, name: b.name.trim() });
    if (pocketsChanged) await rearrangeBinder(b.id);
    toast.show({ message: isNew ? `${b.name.trim()} added` : 'Binder saved', tone: 'success' });
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={isNew ? 'New binder' : `${binder.name} setup`}
      footer={
        <>
          {!isNew && binder.id !== 'binder' && (
            <button
              className="btn btn-danger mr-auto"
              onClick={async () => {
                try {
                  await deleteBinder(binder.id);
                  onClose();
                  onDeleted?.();
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Delete
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save}>
            {isNew ? 'Add binder' : 'Save'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input className="input" placeholder="e.g. Trade binder, Commander staples" value={b.name} onChange={(e) => set({ name: e.target.value })} />
        </label>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Kind of binder</span>
          <BinderTypeChoice value={b.type} onChange={(type) => set({ type })} />
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Pockets on each page</span>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map(([c, r]) => (
              <button key={`${c}x${r}`} type="button" className="chip" aria-pressed={b.cols === c && b.rows === r} onClick={() => set({ cols: c, rows: r })}>
                {c} × {r} <span className="text-xs text-muted">({c * r})</span>
              </button>
            ))}
          </div>
          <div className="flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-1 text-sm">
              Across
              <input type="number" inputMode="numeric" className="input" min={1} max={10} value={b.cols} onChange={(e) => set({ cols: clampSize(Number(e.target.value)) })} />
            </label>
            <span className="pb-3 text-muted">×</span>
            <label className="flex flex-1 flex-col gap-1 text-sm">
              Down
              <input type="number" inputMode="numeric" className="input" min={1} max={10} value={b.rows} onChange={(e) => set({ rows: clampSize(Number(e.target.value)) })} />
            </label>
            <span className="pb-3 text-sm text-muted">= {per} pockets</span>
          </div>
        </div>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Sheets {b.type === 'fixed' ? '(needed to plan the pages)' : '(optional)'}
          <input type="number" inputMode="numeric" className="input" min={0} max={500} placeholder="e.g. 20" value={b.sheets || ''} onChange={(e) => set({ sheets: Math.max(0, Math.min(500, Math.round(Number(e.target.value)) || 0)) })} />
          <span className="text-xs font-normal text-muted">
            Each sheet has a front and a back page.{b.sheets > 0 && ` ${b.sheets * 2} pages, ${b.sheets * 2 * per} pockets.`}
          </span>
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Sort
          <select className="select" value={b.sort} onChange={(e) => set({ sort: e.target.value as BinderSort })}>
            {BINDER_SORTS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="text-xs font-normal text-muted">{BINDER_SORTS.find((o) => o.value === b.sort)?.hint}</span>
        </label>

        <label className="flex min-h-[44px] items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={b.stackCopies} onChange={(e) => set({ stackCopies: e.target.checked })} />
          Put all copies of a card in one pocket
        </label>
        {b.type === 'ring' && !['name', 'price', 'added'].includes(b.sort) && (
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={b.sectionPages} onChange={(e) => set({ sectionPages: e.target.checked })} />
            Start each section on a new page
          </label>
        )}
        {pocketsChanged && <p className="text-sm text-warn">Changing the pockets per page lays the whole binder out again, so cards will change pockets.</p>}
        {!pocketsChanged && planChanged && <p className="text-sm text-warn">You'll be asked to divide the pages among the sections again. Cards stay in their pockets unless you choose to lay them out again.</p>}
        {!isNew && !pocketsChanged && b.sort !== binder.sort && <p className="text-xs text-muted">Changing the sort doesn't move any cards. It decides which section new cards go in and is used when you Re-arrange.</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}

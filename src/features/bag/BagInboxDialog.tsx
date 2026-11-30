import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { useCollection } from '../../db/hooks';
import { bagInboxCards } from '../../db/repo';
import { undoLast } from '../../db/write';
import { formatLabel } from '../../lib/labels';
import type { SearchItem } from '../../search/matcher';
import { describeChunk } from '../../storage/model';
import { TargetPicker, defaultAutofillStart, usePlan, type ImportTarget } from '../import/TargetPicker';

/** Bag the Inbox like an import: auto-fill (or recommended, one bag, a new bag) with physical instructions. */
export function BagInboxDialog({ items, onClose, onDone }: { items: SearchItem[]; onClose: () => void; onDone?: () => void }) {
  const toast = useToast();
  const { slots, boxes, settings, labelOf } = useCollection();
  const [target, setTarget] = useState<ImportTarget>(() => {
    const start = defaultAutofillStart(slots, boxes);
    return start ? { mode: 'autofill', ...start } : { mode: 'recommended' };
  });
  const [busy, setBusy] = useState(false);
  const names = useMemo(() => items.flatMap((i) => Array.from({ length: i.entry.quantity }, () => i.name)), [items]);
  const { plan, error } = usePlan(names, target);
  const total = names.length;
  const chunkLabel = (c: { bagId: string; boxNumber: number; row: number; position: number; kind: string }) =>
    c.kind === 'new' ? formatLabel(settings.labelFormat, c.boxNumber, c.row, c.position) : labelOf(c.bagId);
  const newBags = plan?.newBags.length ?? 0;

  const go = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      await bagInboxCards(
        items.map((i) => ({ entryId: i.entry.id, quantity: i.entry.quantity })),
        plan,
      );
      toast.show({
        message: `✓ Bagged ${total} card${total === 1 ? '' : 's'} into ${plan.chunks.length} bag${plan.chunks.length === 1 ? '' : 's'}${newBags ? ` (${newBags} new)` : ''}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
        duration: 8000,
      });
      onDone?.();
      onClose();
    } catch (e) {
      toast.show({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={`Bag ${total} card${total === 1 ? '' : 's'} from the Inbox`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !plan || !plan.chunks.length} onClick={go}>
            Bag {total} card{total === 1 ? '' : 's'}
            {newBags ? ` (${newBags} new bag${newBags === 1 ? '' : 's'})` : ''}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          Stack the cards in the order the Inbox lists them (A–Z{items.length < 2 ? '' : `, ${items[0].name} first`}), then follow the steps. Bags are filled up to their capacity; new bags are opened where needed.
        </p>
        <TargetPicker target={target} onChange={setTarget} hideInbox title="Where do they go?" />
        {error && <p className="text-sm text-warn">{error}</p>}
        {plan && plan.chunks.length > 0 && (
          <div className="card p-3">
            <h2 className="section-title mb-2">What to do</h2>
            <ol className="flex flex-col gap-1.5 text-sm">
              {plan.chunks.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-muted">{i + 1}.</span>
                  <span>{describeChunk(c, chunkLabel(c))}</span>
                </li>
              ))}
            </ol>
            {plan.chunks.some((c) => c.after > c.capacity) && <p className="mt-2 text-sm text-warn">This puts a bag over its capacity.</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

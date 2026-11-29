import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { BagPicker, type PickedLocation } from '../../components/BagPicker';
import { moveEntries } from '../../db/repo';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { useCollection } from '../../db/hooks';
import { freeSpace } from '../../storage/model';

/** "Move to bag…" for one or more stacks (optionally a partial quantity of a single stack). */
export function MoveDialog({
  open,
  onClose,
  moves,
  onDone,
  title = 'Move to bag…',
  excludeBagId,
}: {
  open: boolean;
  onClose: () => void;
  moves: { entryId: string; quantity?: number; max?: number }[];
  onDone?: () => void;
  title?: string;
  excludeBagId?: string;
}) {
  const [dest, setDest] = useState<PickedLocation | null>(null);
  const [qty, setQty] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const { slotById, labelOf } = useCollection();
  useEffect(() => {
    if (open) {
      setDest(null);
      setQty(null);
      setError(null);
    }
  }, [open]);
  const single = moves.length === 1 && (moves[0].max ?? 0) > 1;
  const total = moves.reduce((s, m) => s + (single ? qty ?? m.max ?? 1 : m.quantity ?? m.max ?? 0), 0);
  const destSlot = dest?.type === 'bag' ? slotById.get(dest.id) : undefined;
  const over = destSlot ? total - freeSpace(destSlot) : 0;

  const submit = async () => {
    if (!dest) return;
    setBusy(true);
    setError(null);
    try {
      const list = single ? [{ entryId: moves[0].entryId, quantity: qty ?? moves[0].max }] : moves.map((m) => ({ entryId: m.entryId, quantity: m.quantity }));
      await moveEntries(list, dest.type, dest.id);
      toast.show({
        message: `Moved ${total} card${total === 1 ? '' : 's'} to ${dest.type === 'bag' ? labelOf(dest.id) : dest.type === 'binder' ? 'the Binder' : 'Inbox'}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
      onDone?.();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!dest || busy} onClick={submit}>
            Move {total} card{total === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {single && (
          <label className="flex flex-col gap-1 text-sm font-medium">
            How many? (of {moves[0].max})
            <input
              type="number"
              inputMode="numeric"
              className="input"
              min={1}
              max={moves[0].max}
              value={qty ?? moves[0].max}
              onChange={(e) => setQty(Math.max(1, Math.min(moves[0].max ?? 1, Number(e.target.value) || 1)))}
            />
          </label>
        )}
        {!single && <p className="text-sm text-muted">{moves.length} stack(s), {total} card(s) selected.</p>}
        <BagPicker value={dest} onChange={setDest} label="Destination" exclude={excludeBagId ? [excludeBagId] : undefined} />
        {over > 0 && <p className="text-sm text-warn">That bag only has room for {freeSpace(destSlot!)} more. It will be over capacity by {over}.</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}

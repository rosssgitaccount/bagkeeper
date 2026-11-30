import type { Entry } from '../db/types';
import { cancelMoves, confirmMoves } from '../db/repo';
import { undoLast } from '../db/write';
import { usePlaceLabel } from '../lib/places';
import { Icon } from './Icon';
import { useToast } from './Toast';

/** "Task: move 2 to Deck: Vampires" with "Card has been moved" / Cancel, for one stack. */
export function PendingMoveNote({ entry, name }: { entry: Entry; name: string }) {
  const placeLabel = usePlaceLabel();
  const toast = useToast();
  const pm = entry.pendingMove;
  if (!pm) return null;
  const to = placeLabel(pm.destType, pm.destId);
  const qty = Math.min(pm.quantity, entry.quantity);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-warn/50 bg-warn/10 px-3 py-2 text-sm">
      <Icon name="move" size={16} className="text-warn" />
      <span className="min-w-0 flex-1">
        Task: move {qty > 1 ? `${qty} ` : ''}to <b>{to}</b>
      </span>
      <button
        className="btn btn-sm btn-primary"
        onClick={async () => {
          try {
            await confirmMoves([entry.id]);
            toast.show({ message: `✓ Confirmed: ${name}${qty > 1 ? ` ×${qty}` : ''} is now in ${to}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
          } catch (e) {
            toast.show({ message: (e as Error).message, tone: 'error' });
          }
        }}
      >
        <Icon name="check" size={16} /> Card has been moved
      </button>
      <button className="btn btn-sm" onClick={() => cancelMoves([entry.id])}>
        Cancel
      </button>
    </div>
  );
}

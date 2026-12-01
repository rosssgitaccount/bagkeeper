import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { cancelMoves, confirmMoves } from '../../db/repo';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { StorageTabs } from '../../components/StorageTabs';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { formatDate } from '../../lib/format';
import { placePath, usePlaceLabel } from '../../lib/places';
import type { SearchItem } from '../../search/matcher';

function Place({ label, to, bag }: { label: string; to: string; bag: boolean }) {
  return bag ? <BagLabel size="sm" label={label} to={to} /> : <LocationChip label={label} to={to} />;
}

/** Every card that has a pending move. */
export function usePendingMoves(): SearchItem[] {
  const { index } = useCollection();
  return useMemo(() => index.items.filter((i) => i.entry.pendingMove).sort((a, b) => a.locSort - b.locSort || a.name.localeCompare(b.name)), [index]);
}

export default function TasksScreen() {
  const pending = usePendingMoves();
  const placeLabel = usePlaceLabel();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  // Grouped by where the cards are now, in walking order.
  const groups = useMemo(() => {
    const out: { from: SearchItem; items: SearchItem[] }[] = [];
    for (const i of pending) {
      const last = out[out.length - 1];
      if (last && last.from.locationLabel === i.locationLabel) last.items.push(i);
      else out.push({ from: i, items: [i] });
    }
    return out;
  }, [pending]);

  const confirm = async (items: SearchItem[]) => {
    setBusy(true);
    try {
      const n = await confirmMoves(items.map((i) => i.entry.id));
      const one = items.length === 1 ? items[0] : null;
      const dest = one ? placeLabel(one.entry.pendingMove!.destType, one.entry.pendingMove!.destId) : '';
      toast.show({
        message: one ? `✓ Confirmed: ${one.name}${n > 1 ? ` ×${n}` : ''} is now in ${dest}` : `✓ Confirmed ${n} cards moved`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
    } catch (e) {
      toast.show({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (items: SearchItem[]) => {
    await cancelMoves(items.map((i) => i.entry.id));
    toast.show({ message: items.length === 1 ? `Cancelled the move of ${items[0].name}` : `Cancelled ${items.length} moves`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
  };

  return (
    <div>
      <PageHeader title="Tasks">
        {pending.length > 1 && (
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => confirm(pending)}>
            <Icon name="check" size={16} /> All moved
          </button>
        )}
      </PageHeader>
      <StorageTabs />
      {pending.length === 0 ? (
        <EmptyState icon="check" title="Nothing to move">
          When you move a card, pick <b>Add to tasks</b> to do it later. It shows up here until you confirm the card has been moved.
        </EmptyState>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">Moves still to do by hand, by where the cards are now (walking order). Nothing changes until you tap <b>Card has been moved</b>.</p>
          <div className="flex flex-col gap-3">
            {groups.map((g) => (
              <section key={g.from.locationLabel} className="card px-3 py-2">
                <div className="flex items-center gap-2 border-b border-line py-1">
                  <span className="text-xs text-muted">From</span>
                  <Place label={g.from.locationLabel} bag={g.from.entry.locationType === 'bag'} to={placePath(g.from.entry.locationType, g.from.entry.locationId, g.from.locationLabel)} />
                  <span className="flex-1" />
                  {g.items.length > 1 && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => confirm(g.items)}>
                      All moved
                    </button>
                  )}
                </div>
                <ul>
                  {g.items.map((i) => {
                    const pm = i.entry.pendingMove!;
                    const to = placeLabel(pm.destType, pm.destId);
                    return (
                      <li key={i.entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/60 py-2 last:border-0">
                        <Link to={i.card ? `/card/${i.card.id}` : '#'} className="w-10 shrink-0" aria-label={`Open ${i.name}`}>
                          <CardImage card={i.card} name={i.name} lang={i.entry.language} />
                        </Link>
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium">{i.name}</span>
                            <FoilMark finish={i.entry.finish} />
                            <span className="shrink-0 text-sm font-semibold tabular-nums">×{Math.min(pm.quantity, i.entry.quantity)}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <Icon name="move" size={14} /> to <Place label={to} bag={pm.destType === 'bag'} to={placePath(pm.destType, pm.destId, to)} />
                            <span>· added {formatDate(pm.at)}</span>
                          </div>
                        </div>
                        <div className="flex w-full gap-2 sm:w-auto">
                          <button className="btn btn-sm btn-primary flex-1 sm:flex-none" disabled={busy} onClick={() => confirm([i])}>
                            <Icon name="check" size={16} /> Card has been moved
                          </button>
                          <button className="btn btn-sm" disabled={busy} onClick={() => cancel([i])} aria-label={`Cancel the move of ${i.name}`}>
                            Cancel
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { planConsolidation, type ConsolidationPlan } from '../../storage/planner';
import { applyConsolidationStep, deleteBag, markBagReusable, renumberRow } from '../../db/repo';
import { db } from '../../db/db';
import { undoHistory } from '../../db/write';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { BagLabel } from '../../components/BagLabel';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { Dialog } from '../../components/Dialog';
import { summarizeHealth } from '../../storage/health';
import { plural } from '../../lib/format';

interface Applied {
  historyId: string;
}

export default function ConsolidateScreen() {
  const [params] = useSearchParams();
  const focus = params.get('bag');
  const navigate = useNavigate();
  const toast = useToast();
  const { slots, thresholds, labelOf, index, bags } = useCollection();
  const [plan, setPlan] = useState<ConsolidationPlan | null>(null);
  const [applied, setApplied] = useState<Record<number, Applied>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [renumbered, setRenumbered] = useState<{ bagId: string; from: string; to: string }[] | null>(null);
  const summary = useMemo(() => summarizeHealth(slots, thresholds), [slots, thresholds]);

  // Snapshot the plan once (it must not reshuffle while you work through it).
  useEffect(() => {
    if (!plan && slots.length) setPlan(planConsolidation(slots, thresholds));
  }, [plan, slots, thresholds]);

  const recalc = () => {
    setPlan(planConsolidation(slots, thresholds));
    setApplied({});
  };

  const cardsIn = (bagId: string) => index.items.filter((i) => i.entry.locationType === 'bag' && i.entry.locationId === bagId).sort((a, b) => a.name.localeCompare(b.name));
  const bagExists = (id: string) => bags.some((b) => b.id === id);

  if (!slots.length) {
    return (
      <div>
        <PageHeader title="Consolidate bags" back={() => navigate(-1)} />
        <EmptyState icon="merge" title="No bags yet" action={<Link className="btn" to="/storage">Storage</Link>} />
      </div>
    );
  }

  const focusStep = plan?.steps.findIndex((s) => s.sourceBagId === focus || s.destBagId === focus) ?? -1;

  return (
    <div>
      <PageHeader title="Consolidate bags" back={() => navigate(-1)}>
        <button className="btn btn-sm" onClick={recalc}>
          <Icon name="flip" size={16} /> Recalculate
        </button>
      </PageHeader>
      <div className="card mb-4 p-3 text-sm">
        <p>
          <strong>{summary.low}</strong> low and <strong>{summary.empty}</strong> empty bags (low = under {thresholds.lowPct}% full). Each step moves one whole bag into another bag with room — one
          physical move per bag, never overfilling, and keeping space reserved for cards that are out with decks.
        </p>
      </div>

      {focus && focusStep === -1 && (
        <p className="card mb-3 border-warn/50 p-3 text-sm text-warn">
          {labelOf(focus)} can't be merged into another bag right now without overfilling it. Try again after other moves, or raise a bag's capacity.
        </p>
      )}

      {plan && plan.steps.length === 0 ? (
        <EmptyState icon="check" title="Nothing to consolidate">
          {summary.low ? 'Low bags exist, but no bag has room to absorb them.' : 'No low bags. Nice and tidy.'}
        </EmptyState>
      ) : (
        <ol className="flex flex-col gap-3">
          {plan?.steps.map((s, i) => {
            const done = applied[i];
            const src = labelOf(s.sourceBagId);
            const dst = labelOf(s.destBagId);
            const cards = done ? [] : cardsIn(s.sourceBagId);
            return (
              <li key={`${s.sourceBagId}-${s.destBagId}`} className={`card p-3 ${i === focusStep ? 'ring-2 ring-accent' : ''} ${done ? 'border-ok/50' : ''}`}>
                <div className="flex items-start gap-3">
                  <label className="flex min-h-[44px] min-w-[44px] cursor-pointer items-start justify-center pt-1">
                    <input
                      type="checkbox"
                      className="h-6 w-6 accent-[rgb(var(--accent))]"
                      aria-label={`Apply step ${i + 1}`}
                      checked={Boolean(done)}
                      disabled={busy !== null}
                      onChange={async (e) => {
                        setBusy(i);
                        try {
                          if (e.target.checked) {
                            await applyConsolidationStep(s.sourceBagId, s.destBagId);
                            const last = await db.history.orderBy('at').reverse().filter((h) => h.kind === 'move' && !h.undone).first();
                            setApplied((a) => ({ ...a, [i]: { historyId: last?.id ?? '' } }));
                            toast.show({ message: `Moved ${src} → ${dst}`, tone: 'success' });
                          } else if (done) {
                            await undoHistory(done.historyId);
                            setApplied((a) => {
                              const n = { ...a };
                              delete n[i];
                              return n;
                            });
                          }
                        } catch (err) {
                          toast.show({ message: (err as Error).message, tone: 'error' });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    />
                  </label>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-muted">Step {i + 1}</span>
                      <span className="text-sm">Move all {plural(s.cardCount, 'card')} from</span>
                      <BagLabel label={src} size="sm" to={`/bag/${encodeURIComponent(src)}`} />
                      <span>→</span>
                      <BagLabel label={dst} size="sm" to={`/bag/${encodeURIComponent(dst)}`} />
                      <span className="text-sm text-muted">
                        ({s.destBefore}→{s.destAfter} of {s.destCapacity})
                      </span>
                    </div>
                    {s.reservedCount > 0 && <p className="mt-1 text-xs text-muted">{plural(s.reservedCount, 'card')} from {src} are out with decks; they'll return to {dst}.</p>}
                    {!done && cards.length > 0 && (
                      <details className="mt-2 text-sm">
                        <summary className="cursor-pointer text-muted">Cards being moved ({plural(cards.length, 'stack')})</summary>
                        <ul className="mt-1 columns-1 text-xs sm:columns-2">
                          {cards.map((c) => (
                            <li key={c.entry.id}>
                              {c.entry.quantity}× {c.name}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {done && bagExists(s.sourceBagId) && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <span className="w-full text-xs text-muted">{src} is now empty:</span>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={async () => {
                            await markBagReusable(s.sourceBagId);
                            toast.show({ message: `${src} kept as an empty, reusable bag (label stays valid)`, tone: 'success' });
                          }}
                        >
                          Mark empty &amp; reusable
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            await deleteBag(s.sourceBagId, 'inbox');
                            toast.show({ message: `Deleted ${src}` });
                          }}
                        >
                          Delete bag
                        </button>
                        <RenumberButton bagId={s.sourceBagId} onDone={setRenumbered} />
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {plan && plan.stuck.length > 0 && (
        <p className="mt-4 text-sm text-muted">
          No room to merge: {plan.stuck.map((id) => labelOf(id)).join(', ')}.
        </p>
      )}

      <Dialog
        open={!!renumbered}
        onClose={() => setRenumbered(null)}
        title="Relabel these bags"
        footer={
          renumbered?.length ? (
            <Link className="btn btn-primary" to={`/labels?bags=${renumbered.map((r) => r.bagId).join(',')}`}>
              <Icon name="print" size={18} /> Print {renumbered.length} new labels
            </Link>
          ) : undefined
        }
      >
        {renumbered?.length ? (
          <ul className="flex flex-col gap-2">
            {renumbered.map((r) => (
              <li key={r.bagId} className="flex items-center gap-2">
                <BagLabel label={r.from} size="sm" /> → <BagLabel label={r.to} size="sm" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">No gaps to close in that row.</p>
        )}
      </Dialog>
    </div>
  );
}

function RenumberButton({ bagId, onDone }: { bagId: string; onDone: (changes: { bagId: string; from: string; to: string }[]) => void }) {
  const { bags } = useCollection();
  const [confirm, setConfirm] = useState(false);
  const bag = bags.find((b) => b.id === bagId);
  if (!bag) return null;
  return (
    <>
      <button className="btn btn-sm" onClick={() => setConfirm(true)}>
        Delete &amp; renumber row
      </button>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Renumber the row?"
        footer={
          <button
            className="btn btn-danger"
            onClick={async () => {
              await deleteBag(bagId, 'inbox');
              const changes = await renumberRow(bag.boxId, bag.row);
              setConfirm(false);
              onDone(changes);
            }}
          >
            Delete bag &amp; renumber
          </button>
        }
      >
        <p className="text-sm">This deletes the empty bag and shifts later bags in the row down to close the gap. Every shifted bag needs a new physical label. Keeping empty bags as reusable avoids relabeling.</p>
      </Dialog>
    </>
  );
}

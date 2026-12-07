import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { deletePullList, rematchPullList, returnDeck, setPickPulled, updateDeck } from '../../db/repo';
import { formatMissing, groupPicks } from '../../pull/match';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { Icon } from '../../components/Icon';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { ProgressBar } from '../../components/FillBar';
import type { PullPick } from '../../db/types';
import { copyText } from '../../lib/clipboard';
import { plural } from '../../lib/format';

export default function PullListScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { pullLists, slotById, labelOf, cards, entries } = useCollection();
  const list = pullLists.find((p) => p.id === id);
  const [returnOpen, setReturnOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    if (!list) return [];
    return groupPicks(list.picks, (p) => {
      if (p.locationType === 'bag') {
        const s = slotById.get(p.locationId);
        return { label: s ? labelOf(p.locationId) : 'Deleted bag', locSort: s ? s.boxNumber * 1e6 + s.row * 1e3 + s.position : 9e8 };
      }
      if (p.locationType === 'binder') return { label: 'Binder', locSort: 1e9 - 1 };
      return { label: 'Inbox', locSort: 1e9 };
    });
  }, [list, slotById, labelOf]);
  const outEntries = useMemo(() => entries.filter((e) => e.locationType === 'out' && e.locationId === id), [entries, id]);
  const outCount = outEntries.reduce((s, e) => s + e.quantity, 0);

  if (!list) {
    return (
      <div>
        <PageHeader title="Pull list" back={() => navigate('/pull')} />
        <EmptyState icon="pull" title="Pull list not found" />
      </div>
    );
  }

  const totalCards = list.picks.reduce((s, p) => s + p.quantity, 0);
  const pulledCards = list.picks.filter((p) => p.pulled).reduce((s, p) => s + (p.pulledQuantity ?? p.quantity), 0);
  const missingTotal = list.missing.reduce((s, m) => s + m.quantity, 0);

  const toggle = async (picks: PullPick[], pulled: boolean) => {
    const res = await setPickPulled(list.id, picks.map((p) => p.id), pulled);
    if (res.short > 0) toast.show({ message: `${res.short} card(s) weren't where expected. Refresh the list.`, tone: 'warn' });
    else if (pulled)
      toast.show({
        message: `${picks.length === 1 ? picks[0].name : `${picks.length} picks`} → Out: ${list.name}`,
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
  };

  return (
    <div>
      <PageHeader title={list.name} back={() => navigate('/pull')} />
      <div className="card mb-4 flex flex-col gap-3 p-3">
        <ProgressBar value={pulledCards} max={totalCards} label={`Pulled so far · ${list.picks.length} pick${list.picks.length === 1 ? '' : 's'} across ${groups.length} location${groups.length === 1 ? '' : 's'}`} />
        <div className="flex flex-wrap gap-2 text-sm">
          <span>
            <strong>{totalCards}</strong> found
          </span>
          <span className={missingTotal ? 'text-warn' : 'text-muted'}>
            <strong>{missingTotal}</strong> missing
          </span>
          {outCount > 0 && <span className="text-accent">{plural(outCount, 'card')} out with this deck</span>}
          {list.status === 'returned' && <span className="text-ok">Returned</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await rematchPullList(list.id);
              setBusy(false);
              toast.show({ message: 'Pick list refreshed', tone: 'success' });
            }}
          >
            <Icon name="flip" size={16} /> Refresh
          </button>
          <button className="btn btn-sm" disabled={!list.picks.some((p) => !p.pulled)} onClick={() => toggle(list.picks.filter((p) => !p.pulled), true)}>
            <Icon name="check" size={16} /> Pull all
          </button>
          <button
            className="btn btn-sm"
            disabled={!outCount}
            title="Track the pulled cards as a deck you keep built (My decks)"
            onClick={async () => {
              await updateDeck(list.id, { kind: 'deck' });
              navigate(`/my-decks/${list.id}`);
            }}
          >
            <Icon name="deck" size={16} /> Keep as deck
          </button>
          <button className="btn btn-sm btn-primary" disabled={!outCount} onClick={() => setReturnOpen(true)}>
            <Icon name="undo" size={16} /> Return deck
          </button>
          <button className="btn btn-sm btn-danger" onClick={() => setDeleteOpen(true)}>
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>

      <h2 className="section-title mb-2">Pick list · walking order</h2>
      {groups.length === 0 && <p className="mb-4 text-sm text-muted">Nothing from this list is in your collection.</p>}
      <div className="mb-6 flex flex-col gap-3">
        {groups.map((g) => {
          const allPulled = g.picks.every((p) => p.pulled);
          return (
            <section key={`${g.locationType}:${g.locationId}`} className={`card overflow-hidden ${allPulled ? 'opacity-60' : ''}`}>
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                {g.locationType === 'bag' ? <BagLabel label={g.label} size="lg" to={`/bag/${encodeURIComponent(g.label)}`} /> : <LocationChip label={g.label} to="/bag/inbox" />}
                <span className="flex-1 text-xs text-muted">{plural(g.picks.reduce((s, p) => s + p.quantity, 0), 'card')}</span>
                {!allPulled && (
                  <button className="btn btn-sm" onClick={() => toggle(g.picks.filter((p) => !p.pulled), true)}>
                    Pull bag
                  </button>
                )}
              </div>
              <ul>
                {g.picks.map((p) => (
                  <li key={p.id} className="border-b border-line/60 last:border-0">
                    <label className="flex min-h-[52px] cursor-pointer items-center gap-3 px-3 py-1.5">
                      <input type="checkbox" className="h-6 w-6 shrink-0 accent-[rgb(var(--accent))]" checked={p.pulled} onChange={(e) => toggle([p], e.target.checked)} aria-label={`Pulled ${p.name}`} />
                      <div className="w-8 shrink-0">
                        <CardImage card={cards.get(p.scryfallId)} name={p.name} lang={p.language} />
                      </div>
                      <span className={`min-w-0 flex-1 ${p.pulled ? 'text-muted line-through' : ''}`}>
                        <span className="font-semibold tabular-nums">{p.quantity}×</span> {p.name} <FoilMark finish={p.finish} />
                        <span className="block text-xs text-muted">
                          {cards.get(p.scryfallId)?.set.toUpperCase()}
                          {p.condition !== 'NM' && ` · ${p.condition}`}
                          {p.pulled && p.pulledQuantity !== undefined && p.pulledQuantity < p.quantity && ` · only ${p.pulledQuantity} found`}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="card mb-4 p-3">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="section-title flex-1">Missing · {missingTotal}</h2>
          <button
            className="btn btn-sm"
            disabled={!list.missing.length}
            onClick={async () => {
              const ok = await copyText(formatMissing(list.missing));
              toast.show({ message: ok ? 'Missing list copied' : "Couldn't copy — select the text below", tone: ok ? 'success' : 'warn' });
            }}
          >
            <Icon name="copy" size={16} /> Copy missing list
          </button>
        </div>
        {list.missing.length ? (
          <textarea readOnly className="input min-h-[100px] py-2 font-mono text-sm" value={formatMissing(list.missing)} aria-label="Missing cards" onFocus={(e) => e.target.select()} />
        ) : (
          <p className="text-sm text-muted">You own every card on this list.</p>
        )}
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-muted">Decklist</summary>
        <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-raised p-3 font-mono text-xs">{list.decklist}</pre>
      </details>

      <Dialog open={returnOpen} onClose={() => setReturnOpen(false)} title={`Return ${list.name}`}>
        <p className="mb-3 text-sm">{plural(outCount, 'card')} are out with this deck. Where should they go?</p>
        <div className="flex flex-col gap-2">
          <button
            className="btn btn-primary"
            onClick={async () => {
              const n = await returnDeck(list.id, 'original');
              setReturnOpen(false);
              toast.show({ message: `Returned ${plural(n, 'card')} to their original bags`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            Return to original bags
          </button>
          <button
            className="btn"
            onClick={async () => {
              const n = await returnDeck(list.id, 'inbox');
              setReturnOpen(false);
              toast.show({ message: `Returned ${plural(n, 'card')} to the Inbox`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            Return to Inbox
          </button>
        </div>
      </Dialog>
      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete pull list?"
        footer={
          <button
            className="btn btn-danger"
            onClick={async () => {
              try {
                await deletePullList(list.id);
                navigate('/pull');
              } catch (e) {
                toast.show({ message: (e as Error).message, tone: 'error' });
                setDeleteOpen(false);
              }
            }}
          >
            Delete
          </button>
        }
      >
        <p className="text-sm">{outCount ? 'Return the deck first — cards are still out.' : 'The decklist and picks are removed. Your cards are not affected.'}</p>
      </Dialog>
      <p className="mt-6 text-center text-xs text-muted">
        <Link to="/pull" className="underline">
          All pull lists
        </Link>
      </p>
    </div>
  );
}

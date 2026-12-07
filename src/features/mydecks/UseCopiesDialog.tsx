import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { planMoves, pullManyIntoDeck } from '../../db/repo';
import { undoLast } from '../../db/write';
import type { Entry, PullList } from '../../db/types';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { FINISH_LABEL, formatMoney, unitPrice, plural } from '../../lib/format';
import { cardKey } from '../../decks/building';
import { copyChoices, pickCopies, type CopyPolicy, type CopySource } from '../../decks/useCopies';
import { isCube } from '../../decks/cube';

const SOURCES: { value: CopySource; label: string }[] = [
  { value: 'bag', label: 'Bags' },
  { value: 'inbox', label: 'Inbox' },
  { value: 'binder', label: 'Binders' },
];

const POLICIES: { value: CopyPolicy; label: string; hint: string }[] = [
  { value: 'listed', label: 'The printing you planned', hint: 'When you picked a printing (or the list named one) and have it; otherwise the cheapest copy.' },
  { value: 'cheapest', label: 'The cheapest copy', hint: 'Foils and pricier printings stay where they are.' },
  { value: 'nicest', label: 'The nicest copy', hint: 'Foils and pricier printings go in.' },
];

/** Puts your own copies of a deck's or cube's planned cards into it: now, or as tasks to pull later. */
export function UseCopiesDialog({ deck, planned, onClose }: { deck: PullList; planned: Entry[]; onClose: () => void }) {
  const { coverage, cards, settings, index } = useCollection();
  const toast = useToast();
  const kind = isCube(deck) ? 'cube' : 'deck';
  const [sources, setSources] = useState<CopySource[]>(['bag', 'inbox', 'binder']);
  const [policy, setPolicy] = useState<CopyPolicy>('listed');
  const [how, setHow] = useState<'tasks' | 'now'>('tasks');
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const itemById = useMemo(() => new Map(index.items.map((i) => [i.entry.id, i])), [index]);

  const choices = useMemo(() => copyChoices(planned, coverage, cards, deck.id, sources, policy), [planned, coverage, cards, deck.id, sources, policy]);
  const moves = useMemo(() => pickCopies(choices, chosen), [choices, chosen]);
  const copies = moves.reduce((t, m) => t + m.quantity, 0);
  const several = choices.filter((c) => c.candidates.length > 1);
  const plannedCopies = planned.reduce((t, w) => t + w.quantity, 0);
  const toGet = planned.reduce((t, w) => t + (coverage.get(w.id)?.short ?? w.quantity), 0);
  const tasked = planned.reduce((t, w) => t + (coverage.get(w.id)?.spares ?? []).filter((s) => s.pendingMove?.destType === 'out' && s.pendingMove.destId === deck.id).reduce((u, s) => u + s.pendingMove!.quantity, 0), 0);
  // Cards still to get that you do own, but in another deck or cube (those aren't taken apart).
  const inOtherDecks = useMemo(() => {
    const short = new Set(planned.filter((w) => (coverage.get(w.id)?.short ?? 0) > 0).map((w) => cardKey(cards.get(w.scryfallId))));
    const names = new Set<string>();
    for (const i of index.items) if (i.entry.locationType === 'out' && i.entry.locationId !== deck.id && short.has(cardKey(i.card))) names.add(i.name);
    return [...names].sort();
  }, [planned, coverage, cards, index, deck.id]);
  const bySource = (s: CopySource) => copyChoices(planned, coverage, cards, deck.id, [s], policy).reduce((t, c) => t + c.need, 0);

  const describe = (e: Entry) => {
    const c = cards.get(e.scryfallId);
    const where = itemById.get(e.id)?.locationLabel ?? '';
    return `${c?.set.toUpperCase() ?? ''} #${c?.collector_number ?? ''}${e.finish !== 'nonfoil' ? ` ${FINISH_LABEL[e.finish]}` : ''}${e.language !== 'en' ? ` ${e.language.toUpperCase()}` : ''}${e.condition !== 'NM' ? ` ${e.condition}` : ''}${e.tags.length ? ` [${e.tags.join(', ')}]` : ''} · ${where}${e.quantity > 1 ? ` (×${e.quantity})` : ''} · ${formatMoney(unitPrice(c, e.finish, settings), settings.currency)}`;
  };

  const go = async () => {
    setBusy(true);
    try {
      if (how === 'now') {
        const n = await pullManyIntoDeck(deck.id, moves);
        toast.show({ message: `✓ ${n} of your cards are now in ${deck.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      } else {
        await planMoves(moves, 'out', deck.id);
        toast.show({ message: `${plural(copies, 'card')} added to Tasks: pull them out bag by bag, then tick them off there`, tone: 'success', duration: 8000, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={`Pull it all out: ${deck.name}`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary flex-1" disabled={busy || !copies} onClick={go}>
            <Icon name="check" size={18} /> {how === 'now' ? `Move ${plural(copies, 'card')} in` : `Add ${plural(copies, 'card')} to Tasks`}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <p>
          {deck.name} plans <b>{plannedCopies}</b> cards. You have <b>{plannedCopies - toGet}</b> of them to spare in your collection
          {tasked ? <> ({tasked} already waiting in <Link to="/tasks" className="text-accent underline">Tasks</Link>)</> : null}; <b>{toGet}</b> are still to get (they're on your wishlist).
          {' '}Cards in your other decks and cubes are never taken.
        </p>
        {inOtherDecks.length > 0 && (
          <p className="text-xs text-muted">
            In another deck or cube, so not used: {inOtherDecks.slice(0, 12).join(', ')}
            {inOtherDecks.length > 12 ? ` and ${inOtherDecks.length - 12} more` : ''}.
          </p>
        )}

        <div>
          <div className="mb-1 font-medium">Take copies from</div>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((s) => (
              <button key={s.value} className="chip" aria-pressed={sources.includes(s.value)} onClick={() => setSources(sources.includes(s.value) ? sources.filter((x) => x !== s.value) : [...sources, s.value])}>
                {s.label} <span className="text-xs text-muted">{bySource(s.value)}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1 font-medium">When you have more than one copy, use</div>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Which copy">
            {POLICIES.map((p) => (
              <button key={p.value} type="button" role="radio" aria-checked={policy === p.value} className={`rounded-lg border p-2 text-left ${policy === p.value ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={() => setPolicy(p.value)}>
                <div className="font-semibold">{p.label}</div>
                <div className="text-xs text-muted">{p.hint}</div>
              </button>
            ))}
          </div>
        </div>

        {several.length > 0 && (
          <details open className="rounded-lg border border-line p-2">
            <summary className="cursor-pointer font-medium">
              You have more than one printing or copy of {several.length} card{several.length === 1 ? '' : 's'}: check which one goes in
            </summary>
            <ul className="mt-2 flex flex-col gap-2">
              {several.map((c) => {
                const name = cards.get(c.wish.scryfallId)?.name ?? '';
                const pick = chosen.get(c.wish.id) ?? c.candidates[0].id;
                return (
                  <li key={c.wish.id} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-[10rem] flex-1 truncate font-medium">
                      {name}
                      {c.need > 1 ? ` ×${c.need}` : ''}
                    </span>
                    <select
                      className="select h-9 min-h-[36px] min-w-0 flex-[2] py-0 text-sm"
                      aria-label={`Which copy of ${name}`}
                      value={pick}
                      onChange={(e) => setChosen(new Map(chosen).set(c.wish.id, e.target.value))}
                    >
                      {c.candidates.map((e) => (
                        <option key={e.id} value={e.id}>
                          {describe(e)}
                        </option>
                      ))}
                    </select>
                  </li>
                );
              })}
            </ul>
          </details>
        )}

        <div>
          <div className="mb-1 font-medium">How</div>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How">
            <button type="button" role="radio" aria-checked={how === 'tasks'} className={`rounded-lg border p-2 text-left ${how === 'tasks' ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={() => setHow('tasks')}>
              <div className="font-semibold">Add them to Tasks</div>
              <div className="text-xs text-muted">Pull them out of your bags when you're ready, bag by bag, and tick them off in Storage → Tasks.</div>
            </button>
            <button type="button" role="radio" aria-checked={how === 'now'} className={`rounded-lg border p-2 text-left ${how === 'now' ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={() => setHow('now')}>
              <div className="font-semibold">I'm pulling them now</div>
              <div className="text-xs text-muted">They move into the {kind} right away (they remember their bag, for taking the {kind} apart later).</div>
            </button>
          </div>
        </div>
        {!copies && <p className="text-warn">Nothing to take from the places you picked.</p>}
      </div>
    </Dialog>
  );
}

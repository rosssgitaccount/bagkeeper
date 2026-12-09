import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { Spinner } from '../../components/FillBar';
import { useToast } from '../../components/Toast';
import { useCollection, useOnline } from '../../db/hooks';
import { changePrintings } from '../../db/repo';
import type { Entry } from '../../db/types';
import { undoLast } from '../../db/write';
import { planPreconPrintings, usePrecons, type Precon } from '../../decks/precons';
import { nameKey } from '../../lib/text';
import { ensureCards } from '../../scryfall/cache';

export interface PrintingStack {
  entry: Entry;
  name: string;
}

/**
 * "Use a precon's printings": the cards of a deck or bag that came out of a preconstructed deck go back
 * on that precon's exact printings (and its foil commander foil). The precons sharing the most cards
 * with them come first; you see every change before it's made, and it's one undo.
 */
export function PreconPrintingsDialog({ stacks, place, onClose }: { stacks: PrintingStack[]; place: string; onClose: () => void }) {
  const { data, loading } = usePrecons();
  const { cards } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Precon | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  // Precons ranked by how many of these cards they have.
  const ranked = useMemo(() => {
    if (!data) return [];
    const mine = new Set(stacks.map((s) => nameKey(s.name)));
    const keys = data.names.map((n) => nameKey(n));
    return data.decks
      .map((d) => ({ d, shared: new Set(d.cards.filter((c) => mine.has(keys[c[1]] ?? '')).map((c) => keys[c[1]])).size }))
      .filter((x) => x.shared > 0)
      .sort((a, b) => b.shared - a.shared || (b.d.date ?? '').localeCompare(a.d.date ?? ''));
  }, [data, stacks]);
  const q = query.trim().toLowerCase();
  const list = q
    ? (data?.decks ?? [])
        .filter((d) => d.name.toLowerCase().includes(q) || d.code.toLowerCase() === q)
        .map((d) => ({ d, shared: ranked.find((r) => r.d.id === d.id)?.shared ?? 0 }))
        .sort((a, b) => b.shared - a.shared)
        .slice(0, 30)
    : ranked.slice(0, 8);

  const plan = useMemo(() => (chosen && data ? planPreconPrintings(chosen, data.names, stacks) : null), [chosen, data, stacks]);

  // Load the precon's printings so the changes can show their sets.
  useEffect(() => {
    if (!plan || !online) return;
    const ids = [...new Set(plan.changes.map((c) => c.to.scryfallId))].filter((id) => !cards.has(id));
    if (ids.length) void ensureCards(ids).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, online]);

  const where = (id: string, finish: Entry['finish']) => {
    const c = cards.get(id);
    return `${c ? `${c.set.toUpperCase()} #${c.collector_number}` : 'precon printing'}${finish !== 'nonfoil' ? ' · foil' : ''}`;
  };
  const picked = plan ? plan.changes.filter((_, i) => !off.has(i)) : [];
  const count = picked.reduce((a, c) => a + c.quantity, 0);

  const apply = async () => {
    if (!chosen || !picked.length) return;
    setBusy(true);
    try {
      const n = await changePrintings(picked, `Use ${chosen.name}'s printings`);
      if (online) void ensureCards(picked.map((c) => c.to.scryfallId)).catch(() => undefined);
      toast.show({ message: `${n} ${n === 1 ? 'card' : 'cards'} now on ${chosen.name}'s printings`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Use a precon's printings"
      wide
      footer={
        chosen ? (
          <>
            <button className="btn" onClick={() => (setChosen(null), setOff(new Set()))}>
              Another precon
            </button>
            <button className="btn btn-primary" disabled={busy || !count} onClick={apply}>
              Change {count} {count === 1 ? 'card' : 'cards'}
            </button>
          </>
        ) : (
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        )
      }
    >
      {!chosen ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted">
            The cards {place} that came out of a preconstructed deck go back on that deck's printings: each card the precon has gets its set, number and finish. Cards it doesn't have stay as they are.
          </p>
          <input className="input" type="search" placeholder="Find a precon by name or set code" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          {loading && !data && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Spinner /> Loading the precons…
            </p>
          )}
          {!q && ranked.length > 0 && <p className="text-xs text-muted">Sharing the most cards with these:</p>}
          <ul className="flex flex-col gap-1">
            {list.map(({ d, shared }) => (
              <li key={d.id}>
                <button className="flex w-full items-baseline gap-2 rounded-lg border border-line px-3 py-2 text-left hover:bg-raised" onClick={() => setChosen(d)}>
                  <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="shrink-0 text-xs text-muted">
                    {d.code} · {d.type.replace(/ Deck$/, '')}
                    {d.date ? ` · ${d.date.slice(0, 4)}` : ''}
                  </span>
                  <span className="w-20 shrink-0 text-right text-xs tabular-nums">{shared ? `${shared} cards` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          {data && !list.length && <p className="text-sm text-muted">{q ? 'No precon by that name.' : 'No precon has these cards.'}</p>}
        </div>
      ) : (
        plan && (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              <b>{chosen.name}</b> <span className="text-muted">({chosen.code})</span>:{' '}
              {plan.changes.length ? `${plan.changes.reduce((a, c) => a + c.quantity, 0)} to change` : 'nothing to change'}
              {plan.matching ? `, ${plan.matching} already on its printing` : ''}
              {plan.other.length ? `, ${plan.other.reduce((a, o) => a + o.quantity, 0)} it doesn't have (left as they are)` : ''}.
            </p>
            {plan.changes.length > 0 && (
              <ul className="flex max-h-[45vh] flex-col overflow-y-auto rounded-lg border border-line">
                {plan.changes.map((c, i) => (
                  <li key={i} className="border-b border-line last:border-0">
                    <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5">
                      <input
                        type="checkbox"
                        checked={!off.has(i)}
                        onChange={() =>
                          setOff((s) => {
                            const n = new Set(s);
                            if (n.has(i)) n.delete(i);
                            else n.add(i);
                            return n;
                          })
                        }
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {c.quantity > 1 ? `${c.quantity} ` : ''}
                        {c.name}
                      </span>
                      <span className="shrink-0 text-xs text-muted">
                        {where(c.from.scryfallId, c.from.finish)} → <span className="text-ink">{where(c.to.scryfallId, c.to.finish)}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {plan.other.length > 0 && (
              <details>
                <summary className="cursor-pointer text-xs text-muted">Not in this precon ({plan.other.length})</summary>
                <p className="mt-1 text-xs text-muted">{plan.other.map((o) => (o.quantity > 1 ? `${o.quantity} ${o.name}` : o.name)).join(', ')}</p>
                <p className="mt-1 text-xs text-muted">A card swapped in from another precon: run this again with that one and untick the rest, or change it with Printing on its card page.</p>
              </details>
            )}
          </div>
        )
      )}
    </Dialog>
  );
}

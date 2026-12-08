import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { fulfillWish, planDeckCards, planMoves, pullIntoDeck, removeWish, updateWish } from '../../db/repo';
import type { Entry, PullList } from '../../db/types';
import { CardImage } from '../../components/CardImage';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { FoilMark } from '../../components/FoilMark';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { copyText } from '../../lib/clipboard';
import { GotWhichDialog } from '../wishlist/GotWhichDialog';
import { resolveDecklist } from '../../decks/resolve';
import { formatMoney, unitPrice } from '../../lib/format';
import { cardType, elsewhereText, TYPE_ORDER } from '../../decks/building';
import { isCube } from '../../decks/cube';
import { frontFace, nameKey } from '../../lib/text';

/** Paste a list of cards to plan for the deck (owned or not). */
export function PlanCardsForm({ deck, onDone }: { deck: PullList; onDone?: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const add = async () => {
    setProgress({ done: 0, total: 0 });
    try {
      const r = await resolveDecklist(text, (done, total) => setProgress({ done, total }));
      const n = await planDeckCards(deck.id, r.cards);
      setText('');
      toast.show({
        message: `Planned ${n} card${n === 1 ? '' : 's'} for ${deck.name}${r.unresolved.length ? `; not recognised: ${r.unresolved.map((u) => u.name).join(', ')}` : ''}`,
        tone: r.unresolved.length ? 'warn' : 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
      onDone?.();
    } catch (e) {
      toast.show({ message: `Couldn't reach Scryfall: ${(e as Error).message}`, tone: 'error' });
    } finally {
      setProgress(null);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <textarea className="input min-h-[90px] py-2 font-mono text-sm" placeholder={'1 Rhystic Study\n1 Smothering Tithe'} aria-label="Cards to plan for this deck" value={text} onChange={(e) => setText(e.target.value)} />
      {progress && progress.total > 0 && <ProgressBar value={progress.done} max={progress.total} label="Matching cards" />}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-sm" disabled={!text.trim() || !!progress} onClick={add}>
          {progress ? <Spinner /> : <Icon name="plus" size={16} />} Plan these cards
        </button>
      </div>
    </div>
  );
}

/**
 * The deck's planned cards: ones you own (with where your spare copies are, to take now or as a task)
 * and ones still to get (on your wishlist; "Got it" puts the new card straight into the deck).
 */
export function PlannedCards({ deck, planned, commanders = [] }: { deck: PullList; planned: Entry[]; commanders?: string[] }) {
  const { cards, coverage, settings, index, pullLists } = useCollection();
  const deckName = useMemo(() => {
    const names = new Map(pullLists.map((p) => [p.id, p.name]));
    return (id: string) => names.get(id) ?? 'another deck';
  }, [pullLists]);
  const toast = useToast();
  const [gotWhich, setGotWhich] = useState<Entry | null>(null);
  const itemById = useMemo(() => new Map(index.items.map((i) => [i.entry.id, i])), [index]);
  /** You got a planned card: it goes straight into the deck (planned as any printing: say which one first). */
  const gotOne = async (e: Entry, got?: { scryfallId: string; finish: Entry['finish'] }) => {
    if (e.anyPrinting && !got) return setGotWhich(e);
    await fulfillWish(e.id, 1, got);
    const name = cards.get(got?.scryfallId ?? e.scryfallId)?.name ?? 'The card';
    toast.show({ message: `✓ ${name} added to ${deck.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
  };
  const rows = useMemo(
    () =>
      planned
        .map((e) => ({ e, card: cards.get(e.scryfallId), cov: coverage.get(e.id) ?? { covered: 0, short: e.quantity, spares: [], elsewhere: [] } }))
        .sort((a, b) => (a.card?.name ?? '').localeCompare(b.card?.name ?? '')),
    [planned, cards, coverage],
  );
  // Decks: by type like the deck below (cubes keep one list).
  const sections = useMemo(() => {
    if (isCube(deck)) return [{ type: '', rows }];
    const by = new Map<string, typeof rows>();
    const cmd = new Set(commanders.map(nameKey));
    const typeOf = (r: (typeof rows)[number]) => (r.card && cmd.has(nameKey(frontFace(r.card.name))) ? 'Commander' : cardType(r.card));
    for (const r of rows) by.set(typeOf(r), [...(by.get(typeOf(r)) ?? []), r]);
    return TYPE_ORDER.filter((t) => by.has(t)).map((t) => ({ type: t, rows: by.get(t)! }));
  }, [rows, deck, commanders]);
  const toGet = rows.reduce((s, r) => s + r.cov.short, 0);
  const owned = rows.reduce((s, r) => s + r.cov.covered, 0);
  // Still to get here, though you own copies: they're in, or set aside for, other decks.
  const busy = rows.reduce((s, r) => s + (r.cov.short > 0 ? Math.min(r.cov.short, r.cov.elsewhere.reduce((t, x) => t + x.quantity, 0)) : 0), 0);
  const cost = rows.reduce((s, r) => s + (unitPrice(r.card, r.e.finish, settings) ?? 0) * r.cov.short, 0);

  const take = async (spare: Entry, name: string, later: boolean) => {
    const where = itemById.get(spare.id)?.locationLabel ?? 'your collection';
    if (later) {
      await planMoves([{ entryId: spare.id, quantity: 1 }], 'out', deck.id);
      toast.show({ message: `Task added: move ${name} from ${where} to ${deck.name}`, tone: 'info', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    } else {
      await pullIntoDeck(deck.id, spare.id, 1);
      toast.show({ message: `✓ ${name}: ${where} → ${deck.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    }
  };

  if (!rows.length) return null;
  return (
    <section className="mb-4" data-swipe="planned" data-swipe-title={`Planned for ${deck.name}`}>
      <h2 className="section-title mb-1">Planned cards · {rows.reduce((s, r) => s + r.e.quantity, 0)}</h2>
      <p className="mb-1.5 text-xs text-muted">
        {owned > 0 && <>{owned} you own: they stay where they are until you pull them out. </>}
        {toGet > 0 ? (
          <>
            {toGet} to get, about {formatMoney(cost, settings.currency)}: they're on your{' '}
            <Link to="/wishlist" className="text-accent underline">
              wishlist
            </Link>
            .{busy > 0 && <> {busy === 1 ? '1 of them is' : `${busy} of them are`} yours, but in or planned for other decks.</>}
          </>
        ) : (
          'Nothing left to get.'
        )}
        {toGet > 0 && (
          <button
            className="ml-2 text-accent underline"
            title="One card per line (“2 Sol Ring”): paste it into a shop's mass entry"
            onClick={async () => {
              const text = rows
                .filter((r) => r.cov.short > 0 && r.card)
                .map((r) => (r.e.anyPrinting ? `${r.cov.short} ${r.card!.name}` : `${r.cov.short} ${r.card!.name} (${r.card!.set.toUpperCase()}) ${r.card!.collector_number}`))
                .join('\n');
              const ok = await copyText(text);
              toast.show({ message: ok ? `Copied the ${toGet === 1 ? 'card' : `${toGet} cards`} to get` : "Couldn't copy", tone: ok ? 'success' : 'error' });
            }}
          >
            Copy the list to buy
          </button>
        )}
      </p>
      {sections.map((sec) => (
      <div key={sec.type} className="mb-2">
      {sec.type && <h3 className="mb-1 mt-2 text-xs font-semibold uppercase tracking-wide text-muted">{sec.type} · {sec.rows.reduce((t, r) => t + r.e.quantity, 0)}</h3>}
      <ul className="card divide-y divide-line">
        {sec.rows.map(({ e, card, cov }) => {
          const name = card?.name ?? 'Loading…';
          const spare = cov.covered > 0 ? cov.spares.find((x) => !x.pendingMove) : undefined;
          const queued = cov.spares.some((x) => x.pendingMove?.destType === 'out' && x.pendingMove.destId === deck.id);
          const spareItem = spare ? itemById.get(spare.id) : undefined;
          const elsewhere = cov.short > 0 ? elsewhereText(cov, deck.id, deckName) : '';
          // Your copy is set aside for another deck's plan but still in a bag: you can use it here instead.
          const claimedSpare = cov.short > 0 && !spare && cov.elsewhere.some((x) => x.kind === 'planned') ? cov.spares.find((x) => !x.pendingMove) : undefined;
          return (
            <li key={e.id} className="flex items-start gap-3 px-3 py-2">
              <span className="w-6 shrink-0 pt-1 text-right font-semibold tabular-nums">{e.quantity}</span>
              <Link to={card ? `/card/${card.id}` : '#'} className={`w-9 shrink-0 ${cov.covered ? '' : 'opacity-60'}`} aria-label={`Open ${name}`}>
                <CardImage card={card} name={name} lang={e.language} />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Link to={card ? `/card/${card.id}` : '#'} className="truncate font-medium hover:underline">
                    {name}
                  </Link>
                  <FoilMark finish={e.finish} />
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                  {cov.covered > 0 && (
                    <span className="rounded bg-ok/15 px-1.5 py-0.5 font-semibold text-ok">
                      {cov.covered === e.quantity ? 'You own it' : `You own ${cov.covered}`}
                    </span>
                  )}
                  {cov.short > 0 && elsewhere && (
                    <span className="rounded bg-accent/15 px-1.5 py-0.5 font-semibold text-accent" title="You own it, but not to spare: each copy counts for one deck (older decks first)">
                      Yours: {elsewhere}
                    </span>
                  )}
                  {cov.short > 0 &&
                    (elsewhere ? (
                      <span className="text-muted">
                        {cov.short === e.quantity ? 'another' : `${cov.short} more`} · {formatMoney(unitPrice(card, e.finish, settings), settings.currency)}
                      </span>
                    ) : (
                      <span className="rounded bg-warn/15 px-1.5 py-0.5 font-semibold text-warn">
                        {cov.short === e.quantity ? 'To get' : `${cov.short} to get`} · {formatMoney(unitPrice(card, e.finish, settings), settings.currency)}
                      </span>
                    ))}
                  {spareItem && (spareItem.entry.locationType === 'bag' ? <BagLabel size="sm" label={spareItem.locationLabel} /> : <LocationChip label={spareItem.locationLabel} />)}
                  {queued && <span className="text-muted">move in Tasks</span>}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {spare && (
                    <>
                      <button className="btn btn-sm btn-ghost" onClick={() => take(spare, name, false)} title={`Move one ${name} into ${deck.name} now`}>
                        Pull this one now
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => take(spare, name, true)} title="Add moving it to Tasks">
                        As a task
                      </button>
                    </>
                  )}
                  {claimedSpare && (
                    <button className="btn btn-sm btn-ghost" onClick={() => take(claimedSpare, name, false)} title={`Move your ${name} from ${itemById.get(claimedSpare.id)?.locationLabel ?? 'your collection'} into ${deck.name} now (the other deck then needs one)`}>
                      Use it here
                    </button>
                  )}
                  {cov.short > 0 && (
                    <button
                      className="btn btn-sm"
                      onClick={() => gotOne(e)}
                      title={e.anyPrinting ? 'You got one: say which printing, and it goes into the deck' : 'You got one: it goes into the deck'}
                    >
                      <Icon name="check" size={16} /> Got one
                    </button>
                  )}
                  <span className="flex-1" />
                  <div className="flex items-center gap-1">
                    <button className="icon-btn h-9 w-9 border border-line" aria-label={`Plan one fewer ${name}`} disabled={e.quantity <= 1} onClick={() => updateWish(e.id, { quantity: e.quantity - 1 })}>
                      <Icon name="minus" size={16} />
                    </button>
                    <button className="icon-btn h-9 w-9 border border-line" aria-label={`Plan one more ${name}`} onClick={() => updateWish(e.id, { quantity: e.quantity + 1 })}>
                      <Icon name="plus" size={16} />
                    </button>
                    <button
                      className="icon-btn h-9 w-9 border border-line text-danger"
                      aria-label={`Drop ${name} from the plan`}
                      onClick={async () => {
                        await removeWish(e.id);
                        toast.show({ message: `Dropped ${name} from the plan`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                      }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      </div>
      ))}
      {gotWhich && (
        <GotWhichDialog
          e={gotWhich}
          card={cards.get(gotWhich.scryfallId)}
          onClose={() => setGotWhich(null)}
          onConfirm={async (scryfallId, finish) => {
            const e = gotWhich;
            setGotWhich(null);
            await gotOne(e, { scryfallId, finish });
          }}
        />
      )}
    </section>
  );
}

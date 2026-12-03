import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { fulfillWish, removeWish, updateWish } from '../../db/repo';
import { undoLast } from '../../db/write';
import { WISHLIST_ID, type Entry } from '../../db/types';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark } from '../../components/LanguagePicker';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { copyText } from '../../lib/clipboard';
import { formatMoney, unitPrice } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import { bindersOf } from '../../storage/binders';
import { describeSlot } from '../../storage/binderSlots';
import { AddWishDialog } from './AddWishDialog';
import { deckPath } from '../../decks/cube';

/** Cards you're looking for: the wishlist, plus wanted cards planned in binder pockets. Handy in a store. */
export default function WishlistScreen() {
  const { wishes, cards, settings, pullLists, coverage } = useCollection();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const binders = useMemo(() => bindersOf(settings), [settings]);

  const decks = useMemo(() => new Map(pullLists.filter((p) => p.kind === 'deck').map((d) => [d.id, d])), [pullLists]);
  // Each row: the copies still wanted (for a deck you're building, only what your spare copies don't cover).
  const rows = useMemo(() => {
    const q = normalizeName(query);
    return wishes
      .map((e) => ({ e, card: cards.get(e.scryfallId), deck: decks.get(e.locationId), want: coverage.get(e.id)?.short ?? e.quantity }))
      .filter((r) => r.want > 0)
      .filter((r) => !q || normalizeName(`${r.card?.name ?? ''} ${r.card?.set ?? ''} ${r.e.notes ?? ''} ${r.deck?.name ?? ''}`).includes(q))
      .sort((a, b) => (a.card?.name ?? '').localeCompare(b.card?.name ?? ''));
  }, [wishes, cards, query, decks, coverage]);
  const groups = useMemo(() => {
    const plain = rows.filter((r) => !r.deck);
    const byDeck = new Map<string, typeof rows>();
    for (const r of rows) if (r.deck) byDeck.set(r.deck.id, [...(byDeck.get(r.deck.id) ?? []), r]);
    return [
      ...(plain.length ? [{ key: 'wishlist', title: '', deckId: '', rows: plain }] : []),
      ...[...byDeck].map(([id, list]) => ({ key: id, title: `For ${decks.get(id)!.name}`, deckId: id, rows: list })).sort((a, b) => a.title.localeCompare(b.title)),
    ];
  }, [rows, decks]);
  const ownedForDecks = wishes.reduce((t, e) => t + (coverage.get(e.id)?.covered ?? 0), 0);
  const total = rows.reduce((t, r) => t + (unitPrice(r.card, r.e.finish, settings) ?? 0) * r.want, 0);
  const count = rows.reduce((t, r) => t + r.want, 0);

  const where = (e: Entry) => {
    if (e.locationId === WISHLIST_ID || decks.has(e.locationId)) return null;
    const b = binders.find((x) => x.id === e.locationId);
    if (!b) return null;
    const slot = e.binderSlots?.[0];
    return { name: b.name, to: `/binder/${b.id}`, pocket: slot !== undefined ? describeSlot(slot, b) : '' };
  };

  const gotIt = async (e: Entry, name: string) => {
    const deck = decks.get(e.locationId);
    const dest = await fulfillWish(e.id, deck ? 1 : undefined);
    if (!dest) return;
    toast.show({
      message: dest === 'deck' ? `✓ ${name} added to ${deck?.name ?? 'the deck'}` : dest === 'binder' ? `✓ ${name} is now in its planned pocket` : `✓ ${name} added to your Inbox (bag it like any new card)`,
      tone: 'success',
      action: { label: 'Undo', onClick: async () => void (await undoLast()) },
    });
  };

  const copyList = async () => {
    const text = rows.map((r) => `${r.want} ${r.card?.name ?? '?'}${r.card ? ` (${r.card.set.toUpperCase()}) ${r.card.collector_number}` : ''}${r.e.finish !== 'nonfoil' ? ` *${r.e.finish === 'foil' ? 'F' : 'E'}*` : ''}`).join('\n');
    const ok = await copyText(text);
    toast.show({ message: ok ? `Copied ${rows.length} cards` : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  return (
    <div>
      <PageHeader title="Wishlist">
        <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} /> Add a card
        </button>
      </PageHeader>

      {wishes.length === 0 ? (
        <EmptyState icon="tag" title="Nothing on your wishlist yet" action={<button className="btn btn-primary" onClick={() => setAdding(true)}>Add a card</button>}>
          Save the cards you're looking for, to check at a store. You can also plan wanted cards in a binder: tap an empty pocket on a binder page.
        </EmptyState>
      ) : (
        <>
          <div className="card mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm">
            <span>
              <b>{count}</b> card{count === 1 ? '' : 's'} wanted · about <b>{formatMoney(total, settings.currency)}</b> at today's prices
            </span>
            <span className="flex-1" />
            <button className="btn btn-sm" onClick={copyList}>
              <Icon name="copy" size={16} /> Copy list
            </button>
          </div>
          <input className="input mb-3 w-full" placeholder="Find on your wishlist" aria-label="Find on your wishlist" value={query} onChange={(e) => setQuery(e.target.value)} />
          {ownedForDecks > 0 && <p className="mb-3 text-xs text-muted">{ownedForDecks} more card{ownedForDecks === 1 ? '' : 's'} planned for your decks are already in your collection, so they aren't listed here (see each deck).</p>}
          {groups.map((g) => (
            <section key={g.key} className="mb-4">
              {g.title && (
                <h2 className="section-title mb-1.5">
                  <Link to={g.deckId && decks.get(g.deckId) ? deckPath(decks.get(g.deckId)!) : "/my-decks"} className="hover:underline">
                    {g.title}
                  </Link>{' '}
                  · {g.rows.reduce((t, r) => t + r.want, 0)}
                </h2>
              )}
          <ul className="card divide-y divide-line pb-0">
            {g.rows.map(({ e, card, deck, want }) => {
              const w = where(e);
              const price = unitPrice(card, e.finish, settings);
              const name = card?.name ?? 'Loading…';
              return (
                <li key={e.id} className="flex items-start gap-3 px-3 py-2.5">
                  <Link to={card ? `/card/${card.id}` : '#'} className="w-12 shrink-0" aria-label={`Open ${name}`}>
                    <CardImage card={card} name={name} lang={e.language} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium">{name}</span>
                      <FoilMark finish={e.finish} />
                      <LangMark language={e.language} />
                    </div>
                    <div className="truncate text-xs text-muted">
                      {card?.set_name} · <span className="uppercase">{card?.set}</span> #{card?.collector_number} · {formatMoney(price, settings.currency)}
                      {want > 1 ? ` × ${want}` : ''}
                      {deck && want < e.quantity ? ` (${e.quantity - want} of ${e.quantity} you own)` : ''}
                    </div>
                    {w && (
                      <Link to={w.to} className="mt-0.5 inline-block text-xs font-medium text-accent hover:underline">
                        Planned in {w.name}
                        {w.pocket ? `, ${w.pocket}` : ''}
                      </Link>
                    )}
                    {e.notes && <div className="mt-0.5 text-xs italic text-muted">{e.notes}</div>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button className="btn btn-sm btn-primary" onClick={() => gotIt(e, name)}>
                        <Icon name="check" size={16} /> {deck && want > 1 ? 'Got one' : 'Got it'}
                      </button>
                      {!w && !deck && (
                        <div className="flex items-center gap-1">
                          <button className="icon-btn h-9 w-9 border border-line" aria-label="One fewer" disabled={e.quantity <= 1} onClick={() => updateWish(e.id, { quantity: e.quantity - 1 })}>
                            <Icon name="minus" size={16} />
                          </button>
                          <span className="w-6 text-center text-sm font-semibold tabular-nums">{e.quantity}</span>
                          <button className="icon-btn h-9 w-9 border border-line" aria-label="One more" onClick={() => updateWish(e.id, { quantity: e.quantity + 1 })}>
                            <Icon name="plus" size={16} />
                          </button>
                        </div>
                      )}
                      <span className="flex-1" />
                      <button
                        className="btn btn-sm btn-danger"
                        aria-label={deck ? `Drop ${name} from the plan for ${deck.name}` : `Remove ${name} from the wishlist`}
                        onClick={async () => {
                          await removeWish(e.id);
                          toast.show({ message: deck ? `Dropped ${name} from ${deck.name}` : `Removed ${name}`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                        }}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
            </section>
          ))}
          {!rows.length && <p className="card p-4 text-sm text-muted">{query ? 'Nothing matches.' : 'Nothing left to get.'}</p>}
          <p className="mt-2 pb-6 text-xs text-muted">“Got it” turns a wanted card into one you own: a card for a deck you're building goes straight into the deck, a card planned in a binder into its pocket, anything else into your Inbox.</p>
        </>
      )}
      {adding && <AddWishDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useCollection, useOnline } from '../../db/hooks';
import { addWish, pullIntoDeck, removeWish, updateDeck } from '../../db/repo';
import type { CachedCard, PullList } from '../../db/types';
import { CardImage } from '../../components/CardImage';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/FillBar';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { commanderSlug, fetchCommanderCards, upgradeScore, type EdhrecCard } from '../../decks/edhrec';
import { formatMoney, unitPrice } from '../../lib/format';
import { frontFace, nameKey } from '../../lib/text';
import { isBasicLand } from '../../pull/match';
import type { SearchItem } from '../../search/matcher';
import type { DeckRow } from '../../decks/stats';
import { SuggestionSwiper, type BuyTotal, type Suggestion } from './SuggestionSwiper';
import { useInDecksByName } from '../decks/shared';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards } from '../../scryfall/cache';

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/**
 * Cards you own (in bags, binders or the Inbox) that EDHREC says decks with this commander play, and
 * that aren't in the deck yet, best first.
 */
export function SuggestedUpgrades({ deck, deckItems, plannedCards = [], defaultCommanders, rows = [] }: { deck: PullList; deckItems: SearchItem[]; /** Cards planned for the deck (not pulled in yet). */ plannedCards?: CachedCard[]; defaultCommanders: string[]; /** The deck and its plan, for the deck bar while swiping. */ rows?: DeckRow[] }) {
  const { index, settings, wishes, cards, coverage } = useCollection();
  const inDecksByName = useInDecksByName();
  const online = useOnline();
  const toast = useToast();
  const [data, setData] = useState<EdhrecCard[] | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'none' | 'error'>('idle');
  const [showAll, setShowAll] = useState(false);
  // Swiping through the suggestions: the list as it was when you started (cards you add stay in it).
  const [swipe, setSwipe] = useState<{ items: Suggestion[]; index: number; mode: 'owned' | 'buy' } | null>(null);
  const [loadingBuy, setLoadingBuy] = useState(false);

  const plannedNames = plannedCards.map((c) => c.name);
  // Commander candidates: legendary creatures (and planeswalkers) in the deck or planned for it.
  const legendaries = useMemo(
    () =>
      [...new Set([...deckItems.map((i) => i.card), ...plannedCards].filter((c): c is CachedCard => !!c && /Legendary/.test(c.card_faces?.[0]?.type_line ?? c.type_line ?? '') && /Creature|Planeswalker/.test(c.type_line ?? '')).map((c) => frontFace(c.name)))].sort(),
    [deckItems, plannedCards],
  );
  const commanders = deck.commander?.length ? deck.commander : defaultCommanders.length ? defaultCommanders : legendaries.slice(0, 1);
  const key = commanderSlug(commanders);

  useEffect(() => {
    if (!commanders.length) return;
    let alive = true;
    setState('loading');
    setData(null);
    fetchCommanderCards(commanders)
      .then((cards) => {
        if (!alive) return;
        setData(cards);
        setState(cards ? 'idle' : 'none');
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, online]);

  const suggestions = useMemo(() => {
    if (!data) return [];
    const inDeck = new Set([...deckItems.map((i) => nameKey(i.name)), ...plannedNames.map(nameKey)]);
    const owned = new Map<string, SearchItem[]>();
    for (const i of index.items) {
      if (i.entry.locationType === 'out' || i.entry.pendingMove) continue;
      const k = nameKey(i.name);
      owned.set(k, [...(owned.get(k) ?? []), i]);
    }
    return data
      .filter((c) => !inDeck.has(nameKey(c.name)) && !isBasicLand(c.name) && owned.has(nameKey(c.name)))
      .map((c) => ({ card: c, copies: owned.get(nameKey(c.name))!.sort((a, b) => a.locSort - b.locSort) }))
      .sort((a, b) => upgradeScore(b.card) - upgradeScore(a.card));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, deckItems, index, plannedNames.join('|')]);

  // Recommended cards you have no copy of (outside decks): what you'd buy.
  const toBuy = useMemo(() => {
    if (!data) return [];
    const inDeck = new Set([...deckItems.map((i) => nameKey(i.name)), ...plannedNames.map(nameKey)]);
    const owned = new Set(index.items.filter((i) => i.entry.locationType !== 'out').map((i) => nameKey(i.name)));
    return data.filter((c) => !inDeck.has(nameKey(c.name)) && !isBasicLand(c.name) && !owned.has(nameKey(c.name))).sort((a, b) => upgradeScore(b) - upgradeScore(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, deckItems, index, plannedNames.join('|')]);

  // The deck's buy list: planned cards with no copy of yours for them, at today's prices.
  const buy: BuyTotal = useMemo(() => {
    let count = 0;
    let cost = 0;
    for (const w of wishes) {
      if (w.locationId !== deck.id) continue;
      const short = coverage.get(w.id)?.short ?? w.quantity;
      if (short <= 0) continue;
      count += short;
      cost += (unitPrice(cards.get(w.scryfallId), w.finish, settings) ?? 0) * short;
    }
    return { count, cost };
  }, [wishes, coverage, cards, settings, deck.id]);

  /** Cards to buy, each with a printing (looked up on Scryfall by name when this device hasn't seen it). */
  const openBuy = async () => {
    setLoadingBuy(true);
    try {
      const list = toBuy.slice(0, 200);
      const byName = new Map<string, CachedCard>();
      for (const c of cards.values()) {
        const k = nameKey(c.name);
        const had = byName.get(k);
        // The cheapest printing seen, for a fair price.
        if (!had || (unitPrice(c, 'nonfoil', settings) ?? Infinity) < (unitPrice(had, 'nonfoil', settings) ?? Infinity)) byName.set(k, c);
      }
      const missing = list.filter((c) => !byName.has(nameKey(c.name)));
      if (missing.length && online) {
        try {
          const res = await scryfall.collection(missing.map((c) => ({ name: c.name })));
          for (const c of await cacheScryfallCards(res.data)) byName.set(nameKey(c.name), c);
        } catch (e) {
          toast.show({ message: `Couldn't get every card's price from Scryfall: ${(e as Error).message}`, tone: 'warn' });
        }
      }
      const items: Suggestion[] = list.map((c) => ({ card: c, copies: [], printing: byName.get(nameKey(c.name)), inDecks: inDecksByName.get(nameKey(c.name))?.map((d) => d.name) }));
      setSwipe({ items, index: 0, mode: 'buy' });
    } finally {
      setLoadingBuy(false);
    }
  };

  if (!commanders.length && deck.format !== 'Commander') return null;

  const take = async (copy: SearchItem, plan: boolean, quiet = false) => {
    if (plan) {
      await addWish({ scryfallId: copy.entry.scryfallId, finish: copy.entry.finish, language: copy.entry.language, deckId: deck.id, anyPrinting: true });
      if (quiet) return;
      toast.show({ message: `Planned ${copy.name} for ${deck.name} (it stays in ${copy.locationLabel} for now)`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    } else {
      await pullIntoDeck(deck.id, copy.entry.id, 1);
      if (quiet) return;
      toast.show({ message: `✓ Moved: ${copy.name} ${copy.locationLabel} → ${deck.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    }
  };

  const shown = showAll ? suggestions.slice(0, 100) : suggestions.slice(0, 12);

  return (
    <section className="mb-4">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <h2 className="section-title flex-1">Suggested upgrades from your collection</h2>
        {suggestions.length > 0 && (
          <button className="btn btn-sm btn-primary" onClick={() => setSwipe({ items: suggestions, index: 0, mode: 'owned' })} title="Go through them one card at a time: swipe up (or ↑) to add, left / right for the next">
            <Icon name="layers" size={16} /> Swipe to build
          </button>
        )}
        {toBuy.length > 0 && (
          <button className="btn btn-sm" disabled={loadingBuy} onClick={openBuy} title="Go through the recommended cards you don't own: swipe up (or ↑) to put one on the deck's buy list, and see what it all comes to">
            {loadingBuy ? <Spinner /> : <Icon name="heart" size={16} />} Swipe cards to buy
          </button>
        )}
        {legendaries.length > 0 && (
          <label className="flex items-center gap-2 text-xs text-muted">
            Commander
            <select
              className="select h-9 min-h-[36px] py-0 text-sm"
              value={commanders.length === 1 ? commanders[0] : ''}
              onChange={(e) => void updateDeck(deck.id, { commander: e.target.value ? [e.target.value] : undefined })}
            >
              {commanders.length !== 1 && <option value="">{commanders.join(' + ') || 'Choose…'}</option>}
              {legendaries.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="card">
        {!commanders.length && <p className="p-3 text-sm text-muted">Add the commander to the deck or its plan (a legendary creature) to get suggestions.</p>}
        {state === 'loading' && (
          <div className="flex items-center gap-2 p-3 text-sm text-muted">
            <Spinner /> Checking EDHREC for {commanders.join(' + ')}…
          </div>
        )}
        {state === 'none' && <p className="p-3 text-sm text-muted">EDHREC has no page for {commanders.join(' + ')} yet.</p>}
        {state === 'error' && <p className="p-3 text-sm text-muted">{online ? "Couldn't reach EDHREC. Try again later." : "You're offline. Suggestions need a connection to EDHREC."}</p>}
        {data && !suggestions.length && <p className="p-3 text-sm text-muted">None of the cards EDHREC recommends for {commanders.join(' + ')} are in your bags or binders (outside this deck).</p>}
        {toBuy.length > 0 && (
          <p className="border-b border-line px-3 py-2 text-xs text-muted">
            {toBuy.length} more recommended card{toBuy.length === 1 ? '' : 's'} you don't have: <b>Swipe cards to buy</b> to pick the ones to get, with what it comes to
            {buy.count > 0 ? ` (the deck's buy list is ${buy.count} card${buy.count === 1 ? '' : 's'}, about ${formatMoney(buy.cost, settings.currency)})` : ''}.
          </p>
        )}
        {suggestions.length > 0 && (
          <>
            <p className="border-b border-line px-3 py-2 text-xs text-muted">
              {suggestions.length} card{suggestions.length === 1 ? '' : 's'} you own that{' '}
              <a className="underline" href={`https://edhrec.com/commanders/${commanderSlug(commanders)}`} target="_blank" rel="noreferrer">
                EDHREC
              </a>{' '}
              recommends for {commanders.join(' + ')}, ranked by how many decks play them and how specific they are to this commander.
            </p>
            <ul className="divide-y divide-line">
              {shown.map(({ card: c, copies }, n) => {
                const best = copies[0];
                const price = unitPrice(best.card, best.entry.finish, settings);
                return (
                  <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                    <button className="w-9 shrink-0" aria-label={`See ${c.name} big and swipe through the suggestions`} onClick={() => setSwipe({ items: suggestions, index: n, mode: 'owned' })}>
                      <CardImage card={best.card} name={c.name} lang={best.entry.language} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{c.name}</div>
                      <div className="truncate text-xs text-muted">
                        {c.category} · in {pct(c.inclusion)} of decks{c.synergy > 0.01 ? ` · +${pct(c.synergy)} synergy` : ''} · {formatMoney(price, settings.currency)}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {copies.slice(0, 2).map((i) =>
                          i.entry.locationType === 'bag' ? <BagLabel key={i.entry.id} size="sm" label={i.locationLabel} to={`/bag/${encodeURIComponent(i.locationLabel)}`} /> : <LocationChip key={i.entry.id} label={i.locationLabel} />,
                        )}
                        {copies.length > 2 && <span className="text-xs text-muted">+{copies.length - 2}</span>}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <button className="btn btn-sm btn-primary" title="Plan it for the deck; it stays where it is until you pull the deck out" onClick={() => take(best, true)}>
                        <Icon name="plus" size={16} /> Plan it
                      </button>
                      <button className="btn btn-sm btn-ghost" title={`Move one from ${best.locationLabel} into the deck now`} onClick={() => take(best, false)}>
                        Take now
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {suggestions.length > shown.length && (
              <button className="btn btn-ghost btn-sm m-2" onClick={() => setShowAll(true)}>
                Show {Math.min(100, suggestions.length) - shown.length} more
              </button>
            )}
          </>
        )}
      </div>
      {swipe && (
        <SuggestionSwiper
          items={swipe.items}
          startIndex={swipe.index}
          rows={rows}
          format={deck.format}
          mode={swipe.mode}
          buy={buy}
          onPlan={async (s) => {
            if (s.copies[0]) return take(s.copies[0], true, true);
            if (s.printing) await addWish({ scryfallId: s.printing.id, deckId: deck.id, anyPrinting: true });
          }}
          onTake={async (s) => {
            if (s.copies[0]) await take(s.copies[0], false, true);
          }}
          onUnplan={async (name) => {
            // The newest planned copy of that card for this deck.
            const w = wishes.filter((x) => x.locationId === deck.id && nameKey(cards.get(x.scryfallId)?.name ?? '') === nameKey(name)).sort((a, b) => b.addedAt - a.addedAt)[0];
            if (w) await removeWish(w.id);
          }}
          onClose={() => setSwipe(null)}
        />
      )}
    </section>
  );
}

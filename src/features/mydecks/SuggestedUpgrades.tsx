import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useOnline } from '../../db/hooks';
import { addWish, pullIntoDeck, updateDeck } from '../../db/repo';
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

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/**
 * Cards you own (in bags, binders or the Inbox) that EDHREC says decks with this commander play, and
 * that aren't in the deck yet, best first.
 */
export function SuggestedUpgrades({ deck, deckItems, plannedCards = [], defaultCommanders }: { deck: PullList; deckItems: SearchItem[]; /** Cards planned for the deck (not pulled in yet). */ plannedCards?: CachedCard[]; defaultCommanders: string[] }) {
  const { index, settings } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const [data, setData] = useState<EdhrecCard[] | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'none' | 'error'>('idle');
  const [showAll, setShowAll] = useState(false);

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

  if (!commanders.length && deck.format !== 'Commander') return null;

  const take = async (copy: SearchItem, plan: boolean) => {
    if (plan) {
      await addWish({ scryfallId: copy.entry.scryfallId, finish: copy.entry.finish, language: copy.entry.language, deckId: deck.id, anyPrinting: true });
      toast.show({ message: `Planned ${copy.name} for ${deck.name} (it stays in ${copy.locationLabel} for now)`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    } else {
      await pullIntoDeck(deck.id, copy.entry.id, 1);
      toast.show({ message: `✓ Moved: ${copy.name} ${copy.locationLabel} → ${deck.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    }
  };

  const shown = showAll ? suggestions.slice(0, 100) : suggestions.slice(0, 12);

  return (
    <section className="mb-4" data-swipe="upgrades" data-swipe-title="Suggestions">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <h2 className="section-title flex-1">Suggested upgrades from your collection</h2>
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
              {shown.map(({ card: c, copies }) => {
                const best = copies[0];
                const price = unitPrice(best.card, best.entry.finish, settings);
                return (
                  <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                    <Link to={best.card ? `/card/${best.card.id}` : '#'} className="w-9 shrink-0" aria-label={`Open ${c.name}`}>
                      <CardImage card={best.card} name={c.name} lang={best.entry.language} />
                    </Link>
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
    </section>
  );
}

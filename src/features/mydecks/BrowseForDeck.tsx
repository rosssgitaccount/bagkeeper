import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { addWish } from '../../db/repo';
import { EMPTY_FILTERS, type Entry, type PullList, type SortKey } from '../../db/types';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { cardKey } from '../../decks/building';
import { formatMoney, plural, unitPrice } from '../../lib/format';
import { search } from '../../search/engine';
import { useQueryScryfall } from '../search/ScryfallStatus';

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'cmc', label: 'Mana value' },
  { value: 'price', label: 'Price' },
  { value: 'location', label: 'Walking order' },
];

/**
 * "What do I own that fits?": your spare cards (bags, binders, Inbox), searched with the usual search words
 * (t:creature cmc<=2, o:draw, otag:ramp, …), kept to the commander's colors, leaving out what's already in
 * the deck or planned. Plan it adds a card to the plan; nothing moves.
 */
export function BrowseForDeck({ deck, planned, identity, commander }: { deck: PullList; planned: Entry[]; identity: string[] | null; commander?: string }) {
  const { index, settings, cards } = useCollection();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [inColors, setInColors] = useState(true);
  const [sort, setSort] = useState<SortKey>('name');
  const [shown, setShown] = useState(30);
  const deferred = useDeferredValue(q);
  const scry = useQueryScryfall(deferred);

  const taken = useMemo(() => {
    const s = new Set<string>();
    for (const w of planned) s.add(cardKey(cards.get(w.scryfallId)));
    for (const i of index.items) if (i.entry.locationType === 'out' && i.entry.locationId === deck.id) s.add(cardKey(i.card, i.name));
    return s;
  }, [planned, cards, index, deck.id]);

  const colorTerm = inColors && identity ? `id:${identity.length ? identity.join('').toLowerCase() : 'c'}` : '';
  const groups = useMemo(() => {
    const r = search(index, `${deferred} ${colorTerm}`.trim(), EMPTY_FILTERS, sort, sort === 'price' ? 'desc' : 'asc', scry.results);
    return r.groups
      .map((g) => ({ ...g, free: g.items.filter((i) => i.entry.locationType !== 'out' && i.entry.locationType !== 'wish' && !i.entry.pendingMove) }))
      .filter((g) => g.free.length && !taken.has(cardKey(g.card, g.name)));
  }, [index, deferred, colorTerm, sort, scry.results, taken]);

  const plan = async (g: (typeof groups)[number]) => {
    const copy = g.free[0];
    await addWish({ scryfallId: copy.entry.scryfallId, finish: copy.entry.finish, language: copy.entry.language, deckId: deck.id, anyPrinting: true });
    toast.show({ message: `Planned ${g.name} for ${deck.name} (it stays in ${copy.locationLabel} for now)`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-[12rem] flex-1" placeholder="e.g. t:creature cmc<=2, o:draw, otag:ramp (empty: everything)" aria-label="Search your cards for this deck" value={q} onChange={(e) => (setQ(e.target.value), setShown(30))} />
        <select className="select h-10 w-auto" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      {identity && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={inColors} onChange={(e) => setInColors(e.target.checked)} />
          Only cards in {commander ? `${commander}'s` : "the commander's"} colors ({identity.length ? identity.join('') : 'colorless'})
        </label>
      )}
      <p className="text-xs text-muted">
        {plural(groups.length, 'card')} you have to spare{groups.length ? '' : ' match'}{scry.loading ? ' so far' : ''}, leaving out the ones already in the deck or planned.
      </p>
      <ul className="card divide-y divide-line" data-swipe="spare">
        {groups.slice(0, shown).map((g) => {
          const copy = g.free[0];
          return (
            <li key={g.key} className="flex items-center gap-3 px-3 py-2">
              <Link to={g.card ? `/card/${g.card.id}` : '#'} className="w-9 shrink-0" aria-label={`Open ${g.name}`}>
                <CardImage card={g.card} name={g.name} lang={copy.entry.language} />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{g.name}</div>
                <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                  <span className="truncate">{g.card?.type_line}</span>
                  <span>· {formatMoney(unitPrice(copy.card, copy.entry.finish, settings), settings.currency)}</span>
                  {copy.entry.locationType === 'bag' ? <BagLabel size="sm" label={copy.locationLabel} /> : <LocationChip label={copy.locationLabel} />}
                  {g.free.length > 1 && <span>+{g.free.length - 1}</span>}
                </div>
              </div>
              <button className="btn btn-sm btn-primary" onClick={() => plan(g)} aria-label={`Plan ${g.name}`}>
                <Icon name="plus" size={16} /> Plan it
              </button>
            </li>
          );
        })}
        {!groups.length && <li className="px-3 py-2 text-sm text-muted">{scry.loading ? 'Looking it up on Scryfall…' : scry.failed ? "Couldn't check with Scryfall. Try again in a minute." : 'Nothing you have to spare matches.'}</li>}
      </ul>
      {groups.length > shown && (
        <button className="btn btn-sm btn-ghost w-fit" onClick={() => setShown(shown + 60)}>
          Show more ({groups.length - shown} left)
        </button>
      )}
    </div>
  );
}

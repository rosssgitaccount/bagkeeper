import { useEffect, useMemo, useRef, useState } from 'react';
import { useCollection, useOnline } from '../../db/hooks';
import { addWish, updateWish } from '../../db/repo';
import type { CachedCard, Entry, PullList } from '../../db/types';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { cardKey } from '../../decks/building';
import { unitPrice } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards } from '../../scryfall/cache';
import type { SearchItem } from '../../search/matcher';
import { AddWishDialog } from '../wishlist/AddWishDialog';

/** "4 Lightning Bolt" / "4x Lightning Bolt" → 4 and the name. */
export function splitQuantity(text: string): { quantity: number; name: string } {
  const m = /^\s*(\d{1,3})\s*x?\s+(.+)$/i.exec(text);
  if (m) return { quantity: Math.max(1, Number(m[1])), name: m[2].trim() };
  return { quantity: 1, name: text.trim() };
}

interface OwnedResult {
  kind: 'owned';
  key: string;
  name: string;
  card?: CachedCard;
  /** Copies free to go in (bags, Inbox, binders). */
  free: number;
  /** Where they are, in walking order. */
  where: SearchItem[];
  /** Copies in your other decks and cubes (not this one). */
  inDecks: number;
  /** The copy used as the planned printing (the cheapest free one). */
  sample: SearchItem;
}

interface NewResult {
  kind: 'new';
  key: string;
  name: string;
}

type Result = OwnedResult | NewResult;

function rank(nameNorm: string, q: string): number {
  if (nameNorm.startsWith(q)) return 0;
  if (nameNorm.includes(` ${q}`)) return 1;
  return 2;
}

/**
 * The deck builder's search box: type a card's name, pick it, and it's planned for the deck. Nothing moves:
 * your copies stay in their bags until you press "Pull it all out". Cards you own show where they are;
 * any other card (from Scryfall) can be planned too, and goes on your wishlist until you get it.
 */
export function AddCardsBox({ deck, planned }: { deck: PullList; planned: Entry[] }) {
  const { index, settings, cards } = useCollection();
  const toast = useToast();
  const online = useOnline();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [choosing, setChoosing] = useState<{ card?: CachedCard; name: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { quantity, name: query } = splitQuantity(text);
  const q = normalizeName(query);

  // Planned count per card (any printing), to show "planned ×2" and to add to the same row.
  const plannedByKey = useMemo(() => {
    const m = new Map<string, Entry>();
    for (const w of planned) m.set(cardKey(cards.get(w.scryfallId)), w);
    return m;
  }, [planned, cards]);
  const inDeckByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of index.items) if (i.entry.locationType === 'out' && i.entry.locationId === deck.id) m.set(cardKey(i.card, i.name), (m.get(cardKey(i.card, i.name)) ?? 0) + i.entry.quantity);
    return m;
  }, [index, deck.id]);

  const owned = useMemo<OwnedResult[]>(() => {
    if (q.length < 2) return [];
    const groups = new Map<string, SearchItem[]>();
    for (const i of index.items) {
      if (!i.nameNorm.includes(q)) continue;
      const k = cardKey(i.card, i.name);
      groups.set(k, [...(groups.get(k) ?? []), i]);
    }
    const price = (i: SearchItem) => unitPrice(i.card, i.entry.finish, settings) ?? Infinity;
    return [...groups]
      .map(([key, items]) => {
        const free = items.filter((i) => i.entry.locationType !== 'out');
        const sorted = [...(free.length ? free : items)].sort((a, b) => price(a) - price(b));
        return {
          kind: 'owned' as const,
          key,
          name: items[0].name,
          card: sorted[0].card,
          free: free.reduce((t, i) => t + i.entry.quantity, 0),
          where: [...free].sort((a, b) => a.locSort - b.locSort),
          inDecks: items.filter((i) => i.entry.locationType === 'out' && i.entry.locationId !== deck.id).reduce((t, i) => t + i.entry.quantity, 0),
          sample: sorted[0],
        };
      })
      .sort((a, b) => rank(normalizeName(a.name), q) - rank(normalizeName(b.name), q) || Number(b.free > 0) - Number(a.free > 0) || a.name.localeCompare(b.name))
      .slice(0, 6);
  }, [index, q, deck.id, settings]);

  // Any other card, from Scryfall's autocomplete.
  useEffect(() => {
    if (!open || q.length < 2 || !online) {
      setRemote([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      scryfall
        .autocomplete(query, ctrl.signal)
        .then((s) => !ctrl.signal.aborted && setRemote(s))
        .catch(() => undefined)
        .finally(() => !ctrl.signal.aborted && setLoading(false));
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, q, open, online]);

  const results = useMemo<Result[]>(() => {
    const ownedNames = new Set(owned.map((o) => normalizeName(o.name)));
    const others = remote.filter((n) => !ownedNames.has(normalizeName(n)) && !ownedNames.has(normalizeName(n.split(' // ')[0]))).slice(0, Math.max(3, 8 - owned.length));
    return [...owned, ...others.map((n) => ({ kind: 'new' as const, key: `new:${n}`, name: n }))];
  }, [owned, remote]);
  useEffect(() => setActive(0), [results.length, q]);

  const done = (name: string, n: number, note: string) => {
    setText('');
    setRemote([]);
    input.current?.focus();
    toast.show({ message: `Planned ${n > 1 ? `${n} ` : ''}${name} for ${deck.name}${note}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
  };

  const add = async (r: Result) => {
    setBusy(r.key);
    try {
      let card: CachedCard | undefined;
      let sample: Entry | undefined;
      if (r.kind === 'owned') {
        card = r.card;
        sample = r.sample.entry;
      } else {
        const found = await scryfall.named(r.name);
        if (!found) throw new Error(`Scryfall doesn't know “${r.name}”`);
        [card] = await cacheScryfallCards([found]);
      }
      if (!card) throw new Error('That card is still loading; try again in a moment');
      const key = cardKey(card, r.name);
      const same = plannedByKey.get(key);
      if (same) await updateWish(same.id, { quantity: same.quantity + quantity });
      else await addWish({ scryfallId: card.id, quantity, finish: sample?.finish ?? 'nonfoil', language: sample?.language ?? 'en', deckId: deck.id, anyPrinting: true });
      const note = r.kind === 'owned' && r.free > 0 ? ` (yours: ${r.where[0]?.locationLabel ?? 'in your collection'}; it stays there for now)` : r.kind === 'owned' && r.inDecks > 0 ? ' (your copies are in other decks: on your wishlist)' : ' (on your wishlist until you get it)';
      done(card.name, quantity, note);
    } catch (e) {
      toast.show({ message: (e as Error).message || "Couldn't reach Scryfall", tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const showList = open && q.length >= 2;
  return (
    <div className="relative">
      <div className="relative">
        <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input
          ref={input}
          data-search-box
          className="input pl-10 pr-10"
          placeholder={`Add a card to the ${deck.format === 'Cube' ? 'cube' : 'deck'}: type its name (e.g. 4 Lightning Bolt)`}
          aria-label="Add a card"
          role="combobox"
          aria-expanded={showList && results.length > 0}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(results.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter' && results[active] && !busy) {
              e.preventDefault();
              void add(results[active]);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
        />
        {(loading || busy) && <Spinner className="absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>
      {showList && (
        <ul className="absolute z-20 mt-1 max-h-[60dvh] w-full overflow-y-auto rounded-lg border border-line bg-raised shadow-xl" role="listbox" aria-label="Cards">
          {results.map((r, n) => {
            const key = r.kind === 'owned' ? r.key : '';
            const plannedHere = key ? plannedByKey.get(key)?.quantity ?? 0 : 0;
            const inDeck = key ? inDeckByKey.get(key) ?? 0 : 0;
            return (
              <li key={r.key} role="option" aria-selected={n === active} className={`flex items-center gap-2 border-b border-line/60 px-2 py-1.5 last:border-0 ${n === active ? 'bg-line/50' : ''}`} onMouseEnter={() => setActive(n)}>
                {r.kind === 'owned' && (
                  <div className="w-8 shrink-0">
                    <CardImage card={r.card} name={r.name} />
                  </div>
                )}
                <button type="button" className="min-w-0 flex-1 text-left" onMouseDown={(e) => e.preventDefault()} onClick={() => add(r)} disabled={!!busy}>
                  <div className="break-words font-medium leading-tight">{r.name}</div>
                  <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                    {r.kind === 'owned' ? (
                      r.free > 0 ? (
                        <>
                          <span className="font-semibold text-ok">You have {r.free}</span>
                          {r.where.slice(0, 2).map((i) => (i.entry.locationType === 'bag' ? <BagLabel key={i.entry.id} size="sm" label={i.locationLabel} /> : <LocationChip key={i.entry.id} label={i.locationLabel} />))}
                          {r.where.length > 2 && <span>+{r.where.length - 2} more</span>}
                        </>
                      ) : (
                        <span className="text-warn">{r.inDecks > 0 ? 'Yours are all in decks: to get' : 'No spare copy: to get'}</span>
                      )
                    ) : (
                      <span className="text-warn">Not in your collection: to get</span>
                    )}
                    {r.kind === 'owned' && r.inDecks > 0 && r.free > 0 && <span>· {r.inDecks} in other decks</span>}
                    {inDeck > 0 && <span>· {inDeck} in this deck</span>}
                    {plannedHere > 0 && <span>· planned ×{plannedHere}</span>}
                  </div>
                </button>
                <button type="button" className="btn btn-sm px-2 sm:px-3" onMouseDown={(e) => e.preventDefault()} onClick={() => setChoosing({ card: r.kind === 'owned' ? r.card : undefined, name: r.name })} title="Choose the printing, finish and language" aria-label={`Choose the printing of ${r.name}`}>
                  <Icon name="cards" size={16} className="sm:hidden" />
                  <span className="hidden sm:inline">Printing…</span>
                </button>
                <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onMouseDown={(e) => e.preventDefault()} onClick={() => add(r)} aria-label={`Plan ${quantity > 1 ? `${quantity} ` : ''}${r.name}`}>
                  {busy === r.key ? <Spinner /> : <Icon name="plus" size={16} />} {quantity > 1 ? quantity : <span className="hidden sm:inline">Add</span>}
                </button>
              </li>
            );
          })}
          {!results.length && !loading && (
            <li className="px-3 py-2 text-sm text-muted">{online ? 'No card by that name.' : "No card by that name in your collection (you're offline, so other cards can't be looked up)."}</li>
          )}
        </ul>
      )}
      <p className="mt-1 text-xs text-muted">Adding a card only plans it: your copies stay where they are until you press <b>Pull it all out</b>.</p>
      {choosing && <AddWishDialog deckId={deck.id} where={deck.name} start={choosing.card} startName={choosing.name} onClose={() => setChoosing(null)} />}
    </div>
  );
}

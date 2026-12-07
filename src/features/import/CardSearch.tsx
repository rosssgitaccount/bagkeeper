import { useEffect, useRef, useState } from 'react';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards, getSets, setIcon } from '../../scryfall/cache';
import type { ScryfallCard, ScryfallSet } from '../../scryfall/types';
import type { CachedCard } from '../../db/types';
import { CardImage } from '../../components/CardImage';
import { Spinner } from '../../components/FillBar';
import { useOnline } from '../../db/hooks';

/** Name input with Scryfall autocomplete. */
export function NameAutocomplete({ initial = '', onPick, autoFocus }: { initial?: string; onPick: (name: string) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState(initial);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const online = useOnline();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!open || q.trim().length < 2 || !online) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(() => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setLoading(true);
      scryfall
        .autocomplete(q, ctrl.signal)
        .then((s) => !ctrl.signal.aborted && setSuggestions(s.slice(0, 12)))
        .catch(() => undefined)
        .finally(() => !ctrl.signal.aborted && setLoading(false));
    }, 200);
    return () => clearTimeout(t);
  }, [q, open, online]);
  return (
    <div className="relative">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) {
            setOpen(false);
            onPick(suggestions[0] ?? q.trim());
          }
        }}
      >
        <input
          className="input pr-10"
          placeholder={online ? 'Card name' : 'Card name (offline: autocomplete unavailable)'}
          value={q}
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={open && suggestions.length > 0}
          aria-autocomplete="list"
          aria-label="Card name"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => q !== initial && setOpen(true)}
        />
        {loading && <Spinner className="absolute right-3 top-3.5" />}
      </form>
      {open && suggestions.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-line bg-raised shadow-xl" role="listbox">
          {suggestions.map((s) => (
            <li key={s}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="block min-h-[44px] w-full px-3 text-left text-base hover:bg-line/60"
                onClick={() => {
                  setQ(s);
                  setOpen(false);
                  onPick(s);
                }}
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Grid of printings for a card name (set symbol, set name, collector number, thumbnail). */
export function PrintingPicker({
  name,
  selectedId,
  onPick,
  initialFilter = '',
  gridClassName = '',
}: {
  name: string;
  selectedId?: string;
  onPick: (card: CachedCard) => void;
  initialFilter?: string;
  /** Extra classes for the grid, e.g. more columns on wide screens. */
  gridClassName?: string;
}) {
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
  const [sets, setSets] = useState<ScryfallSet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState(initialFilter);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setPrints(null);
    setError(null);
    setSlow(false);
    const timer = window.setTimeout(() => !cancelled && setSlow(true), 4000);
    scryfall
      .printsCached(name)
      .then((p) => !cancelled && setPrints(p))
      .catch((e) => !cancelled && setError((e as Error).message));
    getSets()
      .then((s) => !cancelled && setSets(s))
      .catch(() => undefined);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [name]);
  if (error) return <p className="text-sm text-danger">Couldn't load printings: {error}</p>;
  if (!prints)
    return (
      <div className="text-sm text-muted">
        <div className="flex items-center gap-2">
          <Spinner /> Loading printings of {name}…
        </div>
        {slow && <p className="mt-1 text-xs">Scryfall is slow to answer right now (it can take up to half a minute). Everything else still works meanwhile.</p>}
      </div>
    );
  if (!prints.length) return <p className="text-sm text-muted">No printings found for “{name}”.</p>;
  const shown = prints.filter((p) => !filter || p.set_name.toLowerCase().includes(filter.toLowerCase()) || p.set === filter.toLowerCase() || p.collector_number === filter);
  return (
    <div>
      {(prints.length > 8 || filter) && <input className="input mb-2" placeholder="Filter by set or number" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter printings" />}
      <div className={`grid max-h-[50dvh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4 ${gridClassName}`}>
        {shown.map((p) => {
          const icon = setIcon(sets, p.set);
          const on = p.id === selectedId;
          return (
            <button
              key={p.id}
              type="button"
              className={`rounded-lg border p-1 text-left ${on ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`}
              onClick={async () => {
                const [c] = await cacheScryfallCards([p]);
                onPick(c);
              }}
              aria-pressed={on}
            >
              <CardImage card={{ ...toLite(p) }} />
              <div className="mt-1 flex items-center gap-1 text-[11px] leading-tight">
                {icon && <img src={icon} alt="" className="h-3.5 w-3.5 dark:invert" />}
                <span className="truncate font-semibold uppercase">{p.set}</span>
                <span className="ml-auto text-muted">#{p.collector_number}</span>
              </div>
              <div className="truncate text-[11px] text-muted">{p.set_name}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function toLite(p: ScryfallCard): CachedCard {
  return {
    id: p.id,
    name: p.name,
    set: p.set,
    set_name: p.set_name,
    collector_number: p.collector_number,
    rarity: p.rarity,
    colors: p.colors ?? [],
    color_identity: p.color_identity ?? [],
    cmc: p.cmc ?? 0,
    type_line: p.type_line ?? '',
    mana_cost: p.mana_cost,
    image_uris: p.image_uris ?? p.card_faces?.[0]?.image_uris,
    prices: {},
    layout: p.layout,
    fetchedAt: 0,
  };
}

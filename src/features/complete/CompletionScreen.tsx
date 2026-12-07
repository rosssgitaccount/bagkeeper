import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { ownedByPrinting, productKey, scorePrecon, usePrecons, type Precon, type PreconScore } from '../../decks/precons';
import { MINOR_SET_TYPES, setProgress } from '../../decks/sets';
import { normalizeName } from '../../lib/text';
import { getSets } from '../../scryfall/cache';
import type { ScryfallSet } from '../../scryfall/types';
import { OwnedBar, pctText, useOwnedByName } from '../decks/shared';
import { plural } from '../../lib/format';

type Tab = 'precons' | 'sets';
type PreconSort = 'exact' | 'any' | 'newest';
type SetSort = 'pct' | 'owned' | 'newest' | 'name';

interface Scored {
  deck: Precon;
  score: PreconScore;
}

function year(date?: string): string {
  return date ? date.slice(0, 4) : '';
}

function PreconRow({ s, nested }: { s: Scored; nested?: boolean }) {
  return (
    <li>
      <Link to={`/complete/precon/${encodeURIComponent(s.deck.id)}`} className={`flex items-center gap-3 px-3 py-2.5 hover:bg-raised ${nested ? 'pl-6' : ''}`}>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{s.deck.name}</div>
          {!nested && (
            <div className="truncate text-xs text-muted">
              {s.deck.type} · {s.deck.code} {year(s.deck.date) && `· ${year(s.deck.date)}`}
            </div>
          )}
          <OwnedBar pct={s.score.exactPct} className="mt-1.5" />
          <div className="mt-1 text-xs text-muted tabular-nums">
            <b className="text-ink">
              {s.score.exact}/{s.score.total}
            </b>{' '}
            exact printings ({pctText(s.score.exactPct)}) · {s.score.any}/{s.score.total} any printing
          </div>
        </div>
        <span className="shrink-0 text-lg font-bold tabular-nums">{pctText(s.score.exactPct)}</span>
      </Link>
    </li>
  );
}

function PreconsTab() {
  const { entries } = useCollection();
  const byName = useOwnedByName();
  const { data, loading } = usePrecons();
  const [query, setQuery] = useSessionState('complete.q', '');
  const [kind, setKind] = useSessionState('complete.kind', '');
  const [onlyMine, setOnlyMine] = useSessionState('complete.mine', true);
  const [sort, setSort] = useSessionState<PreconSort>('complete.sort', 'exact');
  const byPrinting = useMemo(() => ownedByPrinting(entries), [entries]);
  const scored = useMemo<Scored[]>(() => (data ? data.decks.map((deck) => ({ deck, score: scorePrecon(deck, data.names, byPrinting, byName, { basics: false, extras: true }) })) : []), [data, byPrinting, byName]);
  const kinds = useMemo(() => [...new Set(scored.map((s) => s.deck.type))].sort(), [scored]);

  const groups = useMemo(() => {
    const q = normalizeName(query);
    const shown = scored.filter((s) => (!kind || s.deck.type === kind) && (!onlyMine || s.score.exact > 0) && (!q || normalizeName(`${s.deck.name} ${s.deck.code} ${s.deck.type}`).includes(q)));
    // Decks of one product (the four decks of a Commander year) stay together.
    const byProduct = new Map<string, Scored[]>();
    for (const s of shown) byProduct.set(productKey(s.deck), [...(byProduct.get(productKey(s.deck)) ?? []), s]);
    const list = [...byProduct.values()].map((decks) => {
      const total = decks.reduce((t, d) => t + d.score.total, 0);
      const exact = decks.reduce((t, d) => t + d.score.exact, 0);
      const any = decks.reduce((t, d) => t + d.score.any, 0);
      const best = Math.max(...decks.map((d) => (sort === 'any' ? d.score.anyPct : d.score.exactPct)));
      decks.sort((a, b) => (sort === 'any' ? b.score.anyPct - a.score.anyPct : b.score.exactPct - a.score.exactPct) || a.deck.name.localeCompare(b.deck.name));
      return { decks, total, exact, any, best, date: decks[0].deck.date ?? '' };
    });
    list.sort((a, b) => (sort === 'newest' ? b.date.localeCompare(a.date) : b.best - a.best || b.exact - a.exact));
    return list;
  }, [scored, query, kind, onlyMine, sort]);

  if (!data) {
    return loading ? (
      <div className="flex justify-center py-12">
        <Spinner className="h-6 w-6" />
      </div>
    ) : (
      <p className="card p-4 text-sm text-muted">The precon lists aren't available right now. They're published with the app; try again later.</p>
    );
  }
  const shownDecks = groups.reduce((t, g) => t + g.decks.length, 0);
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input min-w-[12rem] flex-1" placeholder="Search precons (e.g. Nicol Bolas, C17)" aria-label="Search precons" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="select" aria-label="Kind of deck" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <select className="select" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as PreconSort)}>
          <option value="exact">Most complete (exact printings)</option>
          <option value="any">Most complete (any printing)</option>
          <option value="newest">Newest first</option>
        </select>
      </div>
      <label className="mb-3 flex min-h-[40px] items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
        Only precons I own cards from (the exact printings)
      </label>
      <p className="mb-3 text-xs text-muted">
        {shownDecks.toLocaleString()} of {data.decks.length.toLocaleString()} precons. “Exact printings” are the very cards from that product (what you need to put it back together); “any printing” counts other versions too. Basic lands aren't counted; cards out in a pull list or deck don't count.
      </p>
      {groups.length === 0 ? (
        <p className="card p-4 text-sm text-muted">{onlyMine ? "None of your cards are from a precon that matches. Untick “Only precons I own cards from” to see them all." : 'No precons match.'}</p>
      ) : (
        <ul className="flex flex-col gap-2 pb-6">
          {groups.slice(0, 200).map((g) =>
            g.decks.length === 1 ? (
              <li key={productKey(g.decks[0].deck)} className="card overflow-hidden">
                <ul>
                  <PreconRow s={g.decks[0]} />
                </ul>
              </li>
            ) : (
              <li key={productKey(g.decks[0].deck)} className="card overflow-hidden">
                <div className="border-b border-line px-3 py-2">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {g.decks[0].deck.type} · {g.decks[0].deck.code}
                    </span>
                    <span className="shrink-0 text-sm font-bold tabular-nums">{pctText(g.total ? g.exact / g.total : 0)}</span>
                  </div>
                  <div className="text-xs text-muted tabular-nums">
                    All {g.decks.length} decks{year(g.date) && ` · ${year(g.date)}`}: {g.exact}/{g.total} exact printings · {g.any}/{g.total} any printing
                  </div>
                  <OwnedBar pct={g.total ? g.exact / g.total : 0} className="mt-1.5" />
                </div>
                <ul className="divide-y divide-line">
                  {g.decks.map((s) => (
                    <PreconRow key={s.deck.id} s={s} nested />
                  ))}
                </ul>
              </li>
            ),
          )}
          {groups.length > 200 && <li className="py-2 text-center text-xs text-muted">Showing the first 200. Search or pick a kind to narrow it down.</li>}
        </ul>
      )}
    </>
  );
}

function SetsTab() {
  const { index } = useCollection();
  const [sets, setSets] = useState<ScryfallSet[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useSessionState('complete.setq', '');
  const [sort, setSort] = useSessionState<SetSort>('complete.setSort', 'pct');
  const [minor, setMinor] = useSessionState('complete.minor', false);
  useEffect(() => {
    getSets()
      .then(setSets)
      .catch(() => setError("Couldn't load the list of sets from Scryfall. Check your connection."));
  }, []);
  const rows = useMemo(() => {
    if (!sets) return [];
    const q = normalizeName(query);
    const list = setProgress(index.items, sets).filter((s) => (minor || !MINOR_SET_TYPES.has(s.type ?? '')) && (!q || normalizeName(`${s.name} ${s.code}`).includes(q)));
    const key: Record<SetSort, (a: (typeof list)[number], b: (typeof list)[number]) => number> = {
      pct: (a, b) => b.pct - a.pct || b.owned - a.owned,
      owned: (a, b) => b.owned - a.owned,
      newest: (a, b) => (b.released ?? '').localeCompare(a.released ?? ''),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return list.sort(key[sort]);
  }, [sets, index, query, sort, minor]);

  if (!sets) return error ? <p className="card p-4 text-sm text-muted">{error}</p> : <Spinner className="mx-auto my-12 block h-6 w-6" />;
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input min-w-[12rem] flex-1" placeholder="Search sets" aria-label="Search sets" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="select" aria-label="Sort sets" value={sort} onChange={(e) => setSort(e.target.value as SetSort)}>
          <option value="pct">Most complete</option>
          <option value="owned">Most cards owned</option>
          <option value="newest">Newest first</option>
          <option value="name">Name</option>
        </select>
      </div>
      <label className="mb-3 flex min-h-[40px] items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={minor} onChange={(e) => setMinor(e.target.checked)} />
        Include tokens, art cards and other extras
      </label>
      <p className="mb-3 text-xs text-muted">Every set you own a card from. Each printing (collector number) counts once, so showcase and borderless versions are separate cards, as Scryfall counts them.</p>
      <ul className="card divide-y divide-line">
        {rows.map((s) => (
          <li key={s.code}>
            <Link to={`/complete/set/${s.code}`} className="flex items-center gap-3 px-3 py-2.5 hover:bg-raised">
              {s.icon ? <img src={s.icon} alt="" className="h-6 w-6 shrink-0 opacity-80 dark:invert" /> : <span className="h-6 w-6 shrink-0" />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{s.name}</div>
                <div className="text-xs text-muted tabular-nums">
                  {s.code.toUpperCase()}
                  {s.released && ` · ${year(s.released)}`} · {s.owned}/{plural(s.total, 'card')} · {plural(s.copies, 'copy')}
                </div>
                <OwnedBar pct={s.pct} className="mt-1.5" />
              </div>
              <span className="shrink-0 text-lg font-bold tabular-nums">{pctText(s.pct)}</span>
            </Link>
          </li>
        ))}
        {!rows.length && <li className="p-4 text-sm text-muted">No sets match.</li>}
      </ul>
    </>
  );
}

/** Progress toward completing precons (exact printings) and sets. */
export default function CompletionScreen() {
  const [tab, setTab] = useSessionState<Tab>('complete.tab', 'precons');
  return (
    <div>
      <PageHeader title="Precons & sets" />
      <div className="mb-3 flex gap-2" role="tablist">
        {(
          [
            ['precons', 'Precons'],
            ['sets', 'Sets'],
          ] as const
        ).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`btn btn-sm flex-1 ${tab === t ? 'btn-primary' : ''}`} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'precons' ? <PreconsTab /> : <SetsTab />}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { edhrecSlug, usePopularDecks, type PopularDeck } from '../../decks/popular';
import { scoreDeck, type DeckScore } from '../../decks/owned';
import { formatDate } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import { OwnedBar, pctText, useOwnedByName } from './shared';

type SortMode = 'owned' | 'missing' | 'popular';

function DeckRow({ format, deck, score }: { format: string; deck: PopularDeck; score: DeckScore }) {
  const info = [
    deck.share !== undefined ? `${deck.share}% of the meta` : '',
    deck.count !== undefined ? `${deck.count.toLocaleString()} decks` : '',
    deck.price !== undefined ? `$${deck.price.toLocaleString()}` : '',
  ].filter(Boolean);
  return (
    <li>
      <Link to={`/decks/${format}/${encodeURIComponent(deck.id)}`} className="card flex items-center gap-3 p-3 hover:bg-raised">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{deck.name}</div>
          <div className="truncate text-xs text-muted">{info.join(' · ')}</div>
          <OwnedBar pct={score.pct} className="mt-2" />
        </div>
        <div className="shrink-0 text-right">
          <div className="font-bold tabular-nums">
            {score.have}/{score.total}
          </div>
          <div className="text-xs text-muted">{score.missing ? `${pctText(score.pct)} · ${score.missing} to go` : 'You have it all'}</div>
        </div>
        <Icon name="next" className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

/** Legendary creatures (and "can be your commander" cards) in the collection. */
function useOwnedCommanders(): string[] {
  const { cards } = useCollection();
  return useMemo(() => {
    const names = new Set<string>();
    for (const c of cards.values()) {
      const type = c.card_faces?.[0]?.type_line ?? c.type_line ?? '';
      const text = c.oracle_text ?? c.card_faces?.[0]?.oracle_text ?? '';
      if ((/Legendary/.test(type) && /Creature/.test(type)) || /can be your commander/i.test(text)) names.add(c.card_faces?.[0]?.name ?? c.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [cards]);
}

function CommanderLookup({ known }: { known: string[] }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const go = () => name.trim() && navigate(`/decks/commander/${edhrecSlug(name)}`);
  return (
    <form
      className="card mb-3 flex flex-col gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <label htmlFor="commander-lookup" className="text-sm font-medium">
        Any commander
      </label>
      <div className="flex gap-2">
        <input id="commander-lookup" className="input" list="commander-names" placeholder="e.g. Atraxa, Praetors' Voice" value={name} onChange={(e) => setName(e.target.value)} />
        <datalist id="commander-names">
          {known.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <button type="submit" className="btn btn-primary shrink-0" disabled={!name.trim()}>
          Look up
        </button>
      </div>
      <p className="text-xs text-muted">Gets the EDHREC average deck for that commander and checks it against your cards. Needs a connection.</p>
    </form>
  );
}

export default function DecksScreen() {
  const { data, loading, failed } = usePopularDecks();
  const owned = useOwnedByName();
  const ownedCommanders = useOwnedCommanders();
  const [formatId, setFormatId] = useSessionState('decks.format', 'modern');
  const [sort, setSort] = useSessionState<SortMode>('decks.sort', 'owned');
  const [sideboard, setSideboard] = useSessionState('decks.sideboard', false);
  const [query, setQuery] = useState('');

  const formats = data?.formats ?? [];
  const format = formats.find((f) => f.id === formatId) ?? formats[0];
  const isCommander = format?.id === 'commander';

  const rows = useMemo(() => {
    if (!format) return [];
    const q = normalizeName(query);
    const scored = format.decks
      .filter((d) => !q || normalizeName(d.name).includes(q))
      .map((deck, rank) => ({ deck, rank, score: scoreDeck(deck, owned, { sideboard, basics: false }) }));
    if (sort === 'owned') scored.sort((a, b) => b.score.pct - a.score.pct || a.rank - b.rank);
    else if (sort === 'missing') scored.sort((a, b) => a.score.missing - b.score.missing || a.rank - b.rank);
    return scored;
  }, [format, owned, sideboard, sort, query]);

  const commanderIds = useMemo(() => new Set(format?.decks.map((d) => d.id) ?? []), [format]);
  const yourCommanders = isCommander ? ownedCommanders.filter((n) => !commanderIds.has(edhrecSlug(n))) : [];

  return (
    <div>
      <PageHeader title="Deck ideas" />
      <p className="mb-3 text-sm text-muted">Popular decks, ranked by how many of their cards you already own. Basic lands aren't counted.</p>

      {!data && loading && (
        <div className="flex justify-center py-12">
          <Spinner className="h-6 w-6" />
        </div>
      )}
      {!data && !loading && failed && <p className="card p-4 text-sm text-muted">Couldn't load the deck lists. Check your connection and open this page again.</p>}
      {data && formats.length === 0 && <p className="card p-4 text-sm text-muted">No deck lists yet. They're fetched when the app is published, so check back after the next update.</p>}

      {format && (
        <>
          <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Format">
            {formats.map((f) => (
              <button key={f.id} role="tab" aria-selected={f.id === format.id} aria-pressed={f.id === format.id} className="chip shrink-0" onClick={() => setFormatId(f.id)}>
                {f.name}
              </button>
            ))}
          </div>

          {isCommander && <CommanderLookup known={[...new Set([...ownedCommanders, ...format.decks.map((d) => d.name)])]} />}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input className="input min-w-[10rem] flex-1" placeholder="Filter decks" aria-label="Filter decks" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className="select" aria-label="Sort decks" value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
              <option value="owned">Most owned first</option>
              <option value="missing">Fewest cards to go</option>
              <option value="popular">{isCommander ? 'Most built' : 'Most played'}</option>
            </select>
            {!isCommander && (
              <label className="flex min-h-[44px] items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={sideboard} onChange={(e) => setSideboard(e.target.checked)} />
                Count sideboards
              </label>
            )}
          </div>

          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <DeckRow key={r.deck.id} format={format.id} deck={r.deck} score={r.score} />
            ))}
          </ul>
          {rows.length === 0 && <p className="py-6 text-center text-sm text-muted">No decks match.</p>}

          {isCommander && yourCommanders.length > 0 && (
            <section className="mt-5">
              <h2 className="section-title mb-2">Your other commanders</h2>
              <p className="mb-2 text-xs text-muted">Legendary creatures you own that aren't in the list above. Tap one to check its EDHREC average deck.</p>
              <div className="flex flex-wrap gap-2">
                {yourCommanders.map((n) => (
                  <Link key={n} to={`/decks/commander/${edhrecSlug(n)}`} className="chip">
                    {n}
                  </Link>
                ))}
              </div>
            </section>
          )}

          <p className="mt-5 text-xs text-muted">
            {format.name} lists from{' '}
            <a className="underline" href={format.sourceUrl} target="_blank" rel="noreferrer">
              {format.source}
            </a>
            , updated {formatDate(format.fetchedAt)}. {isCommander ? 'Each is the average deck for that commander.' : 'Each archetype shows one recent list.'}
          </p>
        </>
      )}
    </div>
  );
}

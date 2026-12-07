import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { edhrecSlug, usePopularDecks, type PopularDeck } from '../../decks/popular';
import { costToFinish, scoreDeck, type DeckScore, type FinishCost } from '../../decks/owned';
import { formatDate, formatMoney } from '../../lib/format';
import { normalizeName } from '../../lib/text';
import { OwnedBar, pctText, shortDate, useOwnedByName } from './shared';

type SortMode = 'owned' | 'missing' | 'cost' | 'recent' | 'popular';

const ALL = 'all';
const PAGE = 60;

interface Row {
  format: string;
  formatName: string;
  deck: PopularDeck;
  rank: number;
  score: DeckScore;
  finish: FinishCost | null;
  /** The card the search matched, when it wasn't the deck's name. */
  matched?: { name: string; quantity: number };
}

function DeckRow({ row, showFormat }: { row: Row; showFormat: boolean }) {
  const { deck, score, finish, matched } = row;
  const info = [
    showFormat ? row.formatName : '',
    matched ? `plays ${matched.quantity} ${matched.name}` : '',
    deck.share !== undefined ? `${deck.share}% of the meta` : '',
    deck.count !== undefined ? `${deck.count.toLocaleString()} decks` : '',
    deck.date ? `played ${shortDate(deck.date)}` : '',
  ].filter(Boolean);
  const toGo = score.missing ? [pctText(score.pct), finish && finish.cost > 0 ? `${finish.unpriced ? '≥' : ''}${formatMoney(finish.cost, 'USD')} to finish` : `${score.missing} to go`] : ['You have it all'];
  return (
    <li>
      <Link to={`/decks/${row.format}/${encodeURIComponent(deck.id)}`} className="card flex items-center gap-3 p-3 hover:bg-raised">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{deck.name}</div>
          <div className="truncate text-xs text-muted">{info.join(' · ')}</div>
          <OwnedBar pct={score.pct} className="mt-2" />
        </div>
        <div className="shrink-0 text-right">
          <div className="font-bold tabular-nums">
            {score.have}/{score.total}
          </div>
          <div className="text-xs text-muted">{toGo.join(' · ')}</div>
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
  const [query, setQuery] = useSessionState('decks.query', '');
  const [shown, setShown] = useState(PAGE);
  // A link such as /decks?q=Sol%20Ring (from a card's page) searches every format for it.
  const [params, setParams] = useSearchParams();
  const linkQuery = params.get('q');
  useEffect(() => {
    if (linkQuery === null) return;
    setQuery(linkQuery);
    setFormatId(ALL);
    setParams({}, { replace: true });
  }, [linkQuery, setQuery, setFormatId, setParams]);

  const formats = useMemo(() => data?.formats ?? [], [data]);
  const all = formatId === ALL && formats.length > 0;
  const format = all ? undefined : (formats.find((f) => f.id === formatId) ?? formats[0]);
  const isCommander = format?.id === 'commander';
  const prices = data?.prices;
  const hasDates = (all ? formats : format ? [format] : []).some((f) => f.decks.some((d) => d.date));

  // Every deck's card names, normalized once, for searching by card.
  const searchable = useMemo(
    () =>
      formats.flatMap((f) =>
        f.decks.map((deck, rank) => ({
          format: f.id,
          formatName: f.name,
          deck,
          rank,
          name: normalizeName(deck.name),
          cards: [...(deck.commander ?? []).map((n): [number, string] => [1, n]), ...deck.main, ...deck.side].map(([q, n]) => ({ quantity: q, name: n, norm: normalizeName(n) })),
        })),
      ),
    [formats],
  );

  const rows = useMemo(() => {
    const q = normalizeName(query.trim());
    const out: Row[] = [];
    for (const s of searchable) {
      if (!all && s.format !== format?.id) continue;
      let matched: Row['matched'];
      if (q && !s.name.includes(q)) {
        const hit = s.cards.find((c) => c.norm === q) ?? s.cards.find((c) => c.norm.includes(q));
        if (!hit) continue;
        matched = { name: hit.name, quantity: s.cards.filter((c) => c.norm === hit.norm).reduce((t, c) => t + c.quantity, 0) };
      }
      const score = scoreDeck(s.deck, owned, { sideboard, basics: false });
      out.push({ format: s.format, formatName: s.formatName, deck: s.deck, rank: s.rank, score, finish: prices ? costToFinish(score, prices) : null, matched });
    }
    const byRank = (a: Row, b: Row) => a.rank - b.rank || a.formatName.localeCompare(b.formatName);
    const cost = (r: Row) => (r.finish ? r.finish.cost + r.finish.unpriced * 1e6 : Infinity);
    if (sort === 'owned') out.sort((a, b) => b.score.pct - a.score.pct || byRank(a, b));
    else if (sort === 'missing') out.sort((a, b) => a.score.missing - b.score.missing || byRank(a, b));
    else if (sort === 'cost') out.sort((a, b) => cost(a) - cost(b) || a.score.missing - b.score.missing || byRank(a, b));
    else if (sort === 'recent') out.sort((a, b) => (b.deck.date ?? '').localeCompare(a.deck.date ?? '') || byRank(a, b));
    else out.sort(byRank);
    return out;
  }, [searchable, all, format, owned, sideboard, sort, query, prices]);

  const commanderIds = useMemo(() => new Set(format?.decks.map((d) => d.id) ?? []), [format]);
  const yourCommanders = isCommander ? ownedCommanders.filter((n) => !commanderIds.has(edhrecSlug(n))) : [];

  return (
    <div>
      <PageHeader title="Deck ideas" />
      <p className="mb-3 text-sm text-muted">Popular decks, checked against the cards you own. Basic lands aren't counted. Search by deck or by a card in it.</p>

      {!data && loading && (
        <div className="flex justify-center py-12">
          <Spinner className="h-6 w-6" />
        </div>
      )}
      {!data && !loading && failed && <p className="card p-4 text-sm text-muted">Couldn't load the deck lists. Check your connection and open this page again.</p>}
      {data && formats.length === 0 && <p className="card p-4 text-sm text-muted">No deck lists yet. They're fetched when the app is published, so check back after the next update.</p>}

      {(format || all) && (
        <>
          <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Format">
            {[{ id: ALL, name: 'All formats' }, ...formats].map((f) => (
              <button
                key={f.id}
                role="tab"
                aria-selected={all ? f.id === ALL : f.id === format?.id}
                aria-pressed={all ? f.id === ALL : f.id === format?.id}
                className="chip shrink-0"
                onClick={() => (setFormatId(f.id), setShown(PAGE))}
              >
                {f.name}
              </button>
            ))}
          </div>

          {isCommander && format && <CommanderLookup known={[...new Set([...ownedCommanders, ...format.decks.map((d) => d.name)])]} />}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input
              className="input min-w-[10rem] flex-1"
              type="search"
              placeholder="Deck or card name"
              aria-label="Search decks by name or by a card in them"
              data-search-box
              value={query}
              onChange={(e) => (setQuery(e.target.value), setShown(PAGE))}
            />
            <select className="select" aria-label="Sort decks" value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
              <option value="owned">Most owned first</option>
              <option value="missing">Fewest cards to go</option>
              {(prices || sort === 'cost') && <option value="cost">Cheapest to finish</option>}
              {(hasDates || sort === 'recent') && <option value="recent">Newest lists first</option>}
              <option value="popular">{isCommander ? 'Most built' : 'Most played'}</option>
            </select>
            {!isCommander && (
              <label className="flex min-h-[44px] items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={sideboard} onChange={(e) => setSideboard(e.target.checked)} />
                Count sideboards
              </label>
            )}
          </div>

          {query.trim() && rows.length > 0 && <p className="mb-2 text-sm text-muted">{rows.length === 1 ? '1 deck' : `${rows.length} decks`}</p>}
          <ul className="flex flex-col gap-2">
            {rows.slice(0, shown).map((r) => (
              <DeckRow key={`${r.format}/${r.deck.id}`} row={r} showFormat={all} />
            ))}
          </ul>
          {rows.length > shown && (
            <button className="btn btn-sm btn-ghost mt-2" onClick={() => setShown(shown + PAGE * 2)}>
              Show more ({rows.length - shown} left)
            </button>
          )}
          {rows.length === 0 && (
            <p className="py-6 text-center text-sm text-muted">
              No decks match
              {!all && query.trim() ? (
                <>
                  {' '}
                  in {format?.name}.{' '}
                  <button className="underline" onClick={() => setFormatId(ALL)}>
                    Search all formats
                  </button>
                </>
              ) : (
                '.'
              )}
            </p>
          )}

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

          {format ? (
            <p className="mt-5 text-xs text-muted">
              {format.name} lists from{' '}
              <a className="underline" href={format.sourceUrl} target="_blank" rel="noreferrer">
                {format.source}
              </a>
              , updated {formatDate(format.fetchedAt)}. {isCommander ? 'Each is the average deck for that commander.' : 'Each archetype shows its latest list.'}
              {prices ? ' Cost to finish is the cheapest printing of each card you\'re missing, from Scryfall.' : ''}
            </p>
          ) : (
            <p className="mt-5 text-xs text-muted">
              Lists from MTGGoldfish and EDHREC, updated {formatDate(data?.fetchedAt)}.{prices ? ' Cost to finish is the cheapest printing of each card you\'re missing, from Scryfall.' : ''}
            </p>
          )}
        </>
      )}
    </div>
  );
}

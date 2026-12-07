import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSessionState } from '../../db/hooks';
import { createPullList } from '../../db/repo';
import { formatName, startBuilding } from '../../decks/startBuilding';
import { deckPath } from '../../decks/cube';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { useToast } from '../../components/Toast';
import { deckToText, fetchEdhrecDeck, usePopularDecks, type PopularDeck } from '../../decks/popular';
import { costToFinish, scoreDeck, type Board, type DeckLine, type OwnedCard } from '../../decks/owned';
import { copyText } from '../../lib/clipboard';
import { nameKey } from '../../lib/text';
import { formatMoney, plural } from '../../lib/format';
import { OwnedBar, pctText, shortDate, useInDecksByName, useOwnedByName } from './shared';

type Show = 'all' | 'have' | 'missing';

const BOARD_TITLE: Record<Board, string> = { commander: 'Commander', main: 'Main deck', side: 'Sideboard' };

/** The deck from the weekly snapshot, or (for commanders not in it) live from EDHREC. */
function useDeck(formatId: string, id: string): { deck: PopularDeck | null; source: string; loading: boolean; error: string; prices?: Record<string, number> } {
  const { data, loading: snapshotLoading } = usePopularDecks();
  const format = data?.formats.find((f) => f.id === formatId);
  const fromSnapshot = format?.decks.find((d) => d.id === id) ?? null;
  const [liveDeck, setLiveDeck] = useState<PopularDeck | null>(null);
  const [liveState, setLiveState] = useState<'idle' | 'loading' | 'none' | 'error'>('idle');
  const needLive = formatId === 'commander' && !fromSnapshot && !snapshotLoading;
  useEffect(() => {
    if (!needLive) return;
    let alive = true;
    setLiveState('loading');
    fetchEdhrecDeck(id)
      .then((d) => {
        if (!alive) return;
        setLiveDeck(d);
        setLiveState(d ? 'idle' : 'none');
      })
      .catch(() => alive && setLiveState('error'));
    return () => {
      alive = false;
    };
  }, [needLive, id]);
  const deck = fromSnapshot ?? liveDeck;
  const error =
    liveState === 'none'
      ? "EDHREC doesn't have an average deck for this commander (check the spelling, or it may be too new)."
      : liveState === 'error'
        ? "Couldn't reach EDHREC. Check your connection."
        : !deck && !snapshotLoading && formatId !== 'commander'
          ? "This deck isn't in the current lists any more."
          : '';
  return { deck, prices: data?.prices, source: format?.source ?? 'EDHREC', loading: !deck && !error && (snapshotLoading || liveState === 'loading' || needLive), error };
}

function Places({ owned }: { owned?: OwnedCard }) {
  if (!owned) return null;
  const shown = owned.places.slice(0, 3);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {shown.map((p) =>
        p.label === 'Inbox' || p.label === 'Binder' ? (
          <LocationChip key={p.to} label={`${p.label}${p.quantity > 1 ? ` ×${p.quantity}` : ''}`} to={p.to} />
        ) : (
          <BagLabel key={p.to} size="sm" label={`${p.label}${p.quantity > 1 ? ` ×${p.quantity}` : ''}`} to={p.to} />
        ),
      )}
      {owned.places.length > shown.length && <span className="text-xs text-muted">+{owned.places.length - shown.length} more</span>}
    </div>
  );
}

function Line({ line, owned, price, inDecks }: { line: DeckLine; owned?: OwnedCard; price?: number; inDecks?: { id: string; name: string; quantity: number }[] }) {
  const full = line.owned >= line.quantity;
  const tone = full ? 'bg-ok/15 text-ok' : line.owned ? 'bg-warn/15 text-warn' : 'bg-raised text-muted';
  return (
    <li className="flex items-start gap-3 px-3 py-2">
      <span className="w-6 shrink-0 pt-0.5 text-right font-semibold tabular-nums">{line.quantity}</span>
      <div className="min-w-0 flex-1">
        {owned ? (
          <Link to={`/card/${owned.scryfallId}`} className="font-medium hover:underline">
            {line.name}
          </Link>
        ) : (
          <a className="font-medium hover:underline" href={`https://scryfall.com/search?q=${encodeURIComponent(`!"${line.name}"`)}`} target="_blank" rel="noreferrer">
            {line.name}
          </a>
        )}
        {line.basic && <span className="ml-2 text-xs text-muted">basic land</span>}
        {!full && !line.basic && price !== undefined && (
          <span className="ml-2 text-xs text-muted" title="Cheapest printing, per Scryfall">
            {formatMoney(price, 'USD')}
          </span>
        )}
        <Places owned={owned} />
        {!full && !!inDecks?.length && (
          <div className="mt-1 text-xs text-muted" title="Copies in your decks and cubes don't count here: they'd have to come out of that deck">
            Yours, in{' '}
            {inDecks.map((d, n) => (
              <span key={d.id}>
                {n > 0 && ', '}
                <Link to={`/my-decks/${d.id}`} className="text-accent underline">
                  {d.name}
                </Link>
                {d.quantity > 1 && ` ×${d.quantity}`}
              </span>
            ))}
          </div>
        )}
      </div>
      <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${tone}`} title={`You have ${owned?.quantity ?? 0}`}>
        {full ? <Icon name="check" size={12} className="-mt-0.5 mr-0.5 inline" /> : null}
        {line.owned}/{line.quantity}
      </span>
    </li>
  );
}

export default function DeckScreen() {
  const { format = '', id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const owned = useOwnedByName();
  const inDecks = useInDecksByName();
  const { deck, source, loading, error, prices } = useDeck(format, decodeURIComponent(id));
  const [sideboard, setSideboard] = useSessionState('decks.sideboard', false);
  const [show, setShow] = useState<Show>('all');
  const [busy, setBusy] = useState(false);
  const hasSide = Boolean(deck?.side.length);
  const score = useMemo(() => (deck ? scoreDeck(deck, owned, { sideboard, basics: false }) : null), [deck, owned, sideboard]);

  if (!deck || !score) {
    return (
      <div>
        <PageHeader title="Deck" back={() => navigate(-1)} />
        {loading ? (
          <div className="flex justify-center py-12">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <p className="card p-4 text-sm text-muted">{error || 'Deck not found.'}</p>
        )}
      </div>
    );
  }

  const missingLines = score.lines.filter((l) => l.counted && l.owned < l.quantity);
  const finish = prices && score.missing ? costToFinish(score, prices) : null;
  const shownLines = score.lines.filter((l) => (show === 'have' ? l.owned > 0 : show === 'missing' ? l.owned < l.quantity && !l.basic : true));
  const boards = (['commander', 'main', 'side'] as Board[]).filter((b) => shownLines.some((l) => l.board === b));
  const count = (b: Board) => score.lines.filter((l) => l.board === b).reduce((s, l) => s + l.quantity, 0);

  const makePullList = async () => {
    setBusy(true);
    try {
      const list = await createPullList({ name: deck.name, decklist: deckToText(deck, { sideboard: sideboard && hasSide }), exactPrinting: false, ignoreBasics: true });
      navigate(`/pull/${list.id}`);
    } finally {
      setBusy(false);
    }
  };

  const build = async () => {
    setBusy(true);
    try {
      const { deck: d, unresolved } = await startBuilding(deck.name, formatName(format), deckToText(deck, { sideboard: sideboard && hasSide }));
      toast.show({ message: `Started building ${d.name}: every card is planned, nothing has moved${unresolved.length ? `; not recognised: ${unresolved.map((u) => u.name).join(', ')}` : ''}`, tone: unresolved.length ? 'warn' : 'success' });
      navigate(deckPath(d));
    } catch (e) {
      toast.show({ message: `Couldn't reach Scryfall: ${(e as Error).message}`, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const copyMissing = async () => {
    const text = missingLines.map((l) => `${l.quantity - l.owned} ${l.name}`).join('\n');
    const ok = await copyText(text);
    toast.show({ message: ok ? `Copied ${missingLines.length} missing cards` : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  return (
    <div>
      <PageHeader title={deck.name} back={() => navigate(-1)} />

      <div className="card mb-3 p-4">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold tabular-nums">
            {score.have}/{score.total}
          </span>
          <span className="text-sm text-muted">cards you own · {pctText(score.pct)}</span>
        </div>
        <OwnedBar pct={score.pct} className="mt-2" />
        <p className="mt-2 text-xs text-muted">
          {score.missing ? `${score.missing} to go.` : 'You have every card.'} Basic lands aren't counted. Any printing counts; cards that are out in a pull list don't.
        </p>
        <div className="mt-1 text-xs text-muted">
          {[
            deck.share !== undefined ? `${deck.share}% of the meta` : '',
            deck.count !== undefined ? plural(deck.count, 'deck') : '',
            deck.price !== undefined ? `about $${deck.price.toLocaleString()} to buy` : '',
            finish && finish.cost > 0 ? `${finish.unpriced ? 'at least ' : 'about '}${formatMoney(finish.cost, 'USD')} to finish with your cards` : '',
            deck.date ? `list from ${shortDate(deck.date)}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}{' '}
          ·{' '}
          <a className="underline" href={deck.url} target="_blank" rel="noreferrer">
            Open on {source}
          </a>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy || score.have === 0} onClick={makePullList}>
            <Icon name="pull" size={18} /> Make pull list
          </button>
          <button className="btn" disabled={busy} onClick={build} title="Make it a deck you're building: your copies are found and the rest go on your wishlist; nothing moves until you pull it out">
            {busy ? <Spinner /> : <Icon name="deck" size={18} />} Start building it
          </button>
          <button className="btn" disabled={!missingLines.length} onClick={copyMissing}>
            <Icon name="copy" size={18} /> Copy missing cards
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(['all', 'have', 'missing'] as Show[]).map((s) => (
          <button key={s} className="chip" aria-pressed={show === s} onClick={() => setShow(s)}>
            {s === 'all' ? 'All' : s === 'have' ? 'Have' : 'Missing'}
          </button>
        ))}
        <span className="flex-1" />
        {hasSide && (
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={sideboard} onChange={(e) => setSideboard(e.target.checked)} />
            Count sideboard
          </label>
        )}
      </div>

      {boards.map((b) => (
        <section key={b} className="mb-4">
          <h2 className="section-title mb-1.5">
            {BOARD_TITLE[b]} · {count(b)}
            {b === 'side' && !sideboard ? ' (not counted)' : ''}
          </h2>
          <ul className="card divide-y divide-line">
            {shownLines
              .filter((l) => l.board === b)
              .map((l, i) => (
                <Line key={`${l.name}-${i}`} line={l} owned={owned.get(nameKey(l.name))} price={prices?.[l.name]} inDecks={inDecks.get(nameKey(l.name))} />
              ))}
          </ul>
        </section>
      ))}
      {!boards.length && <p className="py-6 text-center text-sm text-muted">{show === 'have' ? "You don't own any of these yet." : 'Nothing missing.'}</p>}
    </div>
  );
}

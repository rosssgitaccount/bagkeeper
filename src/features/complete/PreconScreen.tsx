import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { createPullList } from '../../db/repo';
import { startBuilding } from '../../decks/startBuilding';
import { db } from '../../db/db';
import type { CachedCard } from '../../db/types';
import { ensureCards } from '../../scryfall/cache';
import { deckPath } from '../../decks/cube';
import { PageHeader } from '../../components/EmptyState';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { useToast } from '../../components/Toast';
import { ownedByPrinting, preconToText, productKey, scorePrecon, usePrecons, type PreconBoard, type PreconLine } from '../../decks/precons';
import type { OwnedCard } from '../../decks/owned';
import { copyText } from '../../lib/clipboard';
import { nameKey } from '../../lib/text';
import { OwnedBar, pctText, useOwnedByName } from '../decks/shared';

type Show = 'all' | 'exact' | 'other' | 'missing';

const BOARD_TITLE: Record<PreconBoard, string> = { c: 'Commander', m: 'Main deck', s: 'Sideboard', x: 'Schemes & planes' };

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

function Line({ line, owned }: { line: PreconLine; owned?: OwnedCard }) {
  const status = line.exact >= line.quantity ? 'exact' : line.any > line.exact ? 'other' : line.exact > 0 ? 'some' : 'missing';
  const tone = status === 'exact' ? 'bg-ok/15 text-ok' : status === 'missing' ? 'bg-raised text-muted' : 'bg-warn/15 text-warn';
  const label = status === 'exact' ? `✓ ${line.exact}/${line.quantity}` : status === 'other' ? `${line.exact}/${line.quantity} · other printing` : `${line.exact}/${line.quantity}`;
  return (
    <li className={`flex items-start gap-3 px-3 py-2 ${line.counted ? '' : 'opacity-70'}`}>
      <span className="w-6 shrink-0 pt-0.5 text-right font-semibold tabular-nums">{line.quantity}</span>
      <div className="min-w-0 flex-1">
        <Link to={`/card/${line.scryfallId}`} className="font-medium hover:underline">
          {line.name}
        </Link>
        {line.foil && <span className="ml-1.5 text-xs text-muted">✦ foil</span>}
        {line.basic && <span className="ml-2 text-xs text-muted">basic land</span>}
        {line.any > 0 && <Places owned={owned} />}
      </div>
      <span className={`shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${tone}`} title={`Exact printing: ${line.exact} · any printing: ${line.any}`}>
        {label}
      </span>
    </li>
  );
}

export default function PreconScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { entries, cards } = useCollection();
  const byName = useOwnedByName();
  const { data, loading } = usePrecons();
  const [basics, setBasics] = useSessionState('precon.basics', false);
  const [show, setShow] = useState<Show>('all');
  const [busy, setBusy] = useState(false);
  const byPrinting = useMemo(() => ownedByPrinting(entries), [entries]);
  const deck = data?.decks.find((d) => d.id === decodeURIComponent(id));
  const score = useMemo(() => (deck && data ? scorePrecon(deck, data.names, byPrinting, byName, { basics, extras: true }) : null), [deck, data, byPrinting, byName, basics]);
  // The other decks of the same product (e.g. the rest of Commander 2017).
  const siblings = useMemo(() => (deck && data ? data.decks.filter((d) => d.id !== deck.id && productKey(d) === productKey(deck)) : []), [deck, data]);

  if (!deck || !score || !data) {
    return (
      <div>
        <PageHeader title="Precon" back={() => navigate(-1)} />
        {loading ? <Spinner className="mx-auto my-12 block h-6 w-6" /> : <p className="card p-4 text-sm text-muted">This precon isn't in the current lists.</p>}
      </div>
    );
  }

  const shownLines = score.lines.filter((l) => (show === 'exact' ? l.exact > 0 : show === 'other' ? l.any > l.exact : show === 'missing' ? l.exact < l.quantity && !(l.basic && !basics) : true));
  const boards = (['c', 'm', 's', 'x'] as PreconBoard[]).filter((b) => shownLines.some((l) => l.board === b));
  const missing = score.lines.filter((l) => l.counted && l.exact < l.quantity);

  /**
   * The precon as a list with each card's set and number. Its printings are looked up first: a card
   * this device hasn't seen yet would otherwise go in by name only, and come out as any printing.
   */
  const preconList = async () => {
    const ids = [...new Set(score.lines.map((l) => l.scryfallId))];
    await ensureCards(ids).catch(() => undefined);
    const found = (await db.cardCache.bulkGet(ids)).filter((c): c is CachedCard => !!c);
    return preconToText(score.lines, new Map([...cards, ...found.map((c) => [c.id, c] as const)]), { onlyCounted: false });
  };
  const makePullList = async (exactPrinting: boolean) => {
    setBusy(true);
    try {
      const list = await createPullList({ name: deck.name, decklist: await preconList(), exactPrinting, ignoreBasics: !basics });
      navigate(`/pull/${list.id}`);
    } finally {
      setBusy(false);
    }
  };
  const build = async () => {
    setBusy(true);
    try {
      const { deck: d, unresolved } = await startBuilding(deck.name, 'Commander', await preconList());
      toast.show({ message: `Started building ${d.name}: every card is planned, nothing has moved${unresolved.length ? `; not recognised: ${unresolved.map((u) => u.name).join(', ')}` : ''}`, tone: unresolved.length ? 'warn' : 'success' });
      navigate(deckPath(d));
    } catch (e) {
      toast.show({ message: `Couldn't reach Scryfall: ${(e as Error).message}`, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const copyMissing = async () => {
    const text = missing.map((l) => `${l.quantity - l.exact} ${l.name}`).join('\n');
    const ok = await copyText(text);
    toast.show({ message: ok ? `Copied ${missing.length} missing cards` : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  return (
    <div>
      <PageHeader title={deck.name} back={() => navigate(-1)} />
      <div className="card mb-3 p-4">
        <div className="text-xs text-muted">
          {deck.type} · {deck.code}
          {deck.date && ` · ${deck.date}`}
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-bold tabular-nums">
            {score.exact}/{score.total}
          </span>
          <span className="text-sm text-muted">exact printings · {pctText(score.exactPct)}</span>
        </div>
        <OwnedBar pct={score.exactPct} className="mt-2" />
        <p className="mt-2 text-sm">
          With other printings: <b className="tabular-nums">{score.any}/{score.total}</b> ({pctText(score.anyPct)})
        </p>
        <p className="mt-1 text-xs text-muted">
          {score.total - score.exact ? `${score.total - score.exact} exact cards to go to put it back together.` : 'You have every card from this precon.'} {basics ? '' : "Basic lands aren't counted."} Cards out in a pull list or deck don't count.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy || score.exact === 0} onClick={() => makePullList(true)} title="Pull the exact printings you have">
            <Icon name="pull" size={18} /> Pull list: exact printings
          </button>
          <button className="btn" disabled={busy || score.any === 0} onClick={() => makePullList(false)} title="Pull any printing you have of each card">
            <Icon name="pull" size={18} /> Pull list: any printing
          </button>
          <button className="btn" disabled={busy} onClick={build} title="Make it a deck you're building (the precon's printings): your copies are found and the rest go on your wishlist; nothing moves until you pull it out">
            <Icon name="deck" size={18} /> Start building it
          </button>
          <button className="btn" disabled={!missing.length} onClick={copyMissing}>
            <Icon name="copy" size={18} /> Copy missing cards
          </button>
        </div>
      </div>

      {siblings.length > 0 && (
        <div className="card mb-3 p-3 text-sm">
          <div className="mb-1 font-semibold">Other decks in this product</div>
          <ul className="flex flex-col gap-1">
            {siblings.map((d) => {
              const s = scorePrecon(d, data.names, byPrinting, byName, { basics, extras: true });
              return (
                <li key={d.id}>
                  <Link className="flex items-center gap-2 hover:underline" to={`/complete/precon/${encodeURIComponent(d.id)}`} replace>
                    <span className="min-w-0 flex-1 truncate">{d.name}</span>
                    <span className="shrink-0 text-xs text-muted tabular-nums">
                      {s.exact}/{s.total} · {pctText(s.exactPct)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(
          [
            ['all', 'All'],
            ['exact', 'Have (exact)'],
            ['other', 'Other printing'],
            ['missing', 'Missing'],
          ] as [Show, string][]
        ).map(([s, label]) => (
          <button key={s} className="chip" aria-pressed={show === s} onClick={() => setShow(s)}>
            {label}
          </button>
        ))}
        <span className="flex-1" />
        <label className="flex min-h-[44px] items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={basics} onChange={(e) => setBasics(e.target.checked)} />
          Count basic lands
        </label>
      </div>

      {boards.map((b) => (
        <section key={b} className="mb-4">
          <h2 className="section-title mb-1.5">
            {BOARD_TITLE[b]} · {score.lines.filter((l) => l.board === b).reduce((t, l) => t + l.quantity, 0)}
          </h2>
          <ul className="card divide-y divide-line">
            {shownLines
              .filter((l) => l.board === b)
              .map((l, i) => (
                <Line key={`${l.scryfallId}-${i}`} line={l} owned={byName.get(nameKey(l.name))} />
              ))}
          </ul>
        </section>
      ))}
      {!boards.length && <p className="py-6 text-center text-sm text-muted">Nothing here.</p>}
      <p className="pb-6 text-xs text-muted">Deck lists from MTGJSON.</p>
    </div>
  );
}

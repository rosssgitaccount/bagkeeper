import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { addCardsToDeck, deletePullList, removeFromDeck, returnDeck, updateDeck } from '../../db/repo';
import type { PullList } from '../../db/types';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark } from '../../components/LanguagePicker';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { copyText } from '../../lib/clipboard';
import { formatMoney, unitPrice, plural } from '../../lib/format';
import { frontFace, nameKey } from '../../lib/text';
import { SuggestedUpgrades } from './SuggestedUpgrades';
import { PlanCardsForm, PlannedCards } from './PlannedCards';
import { cubeCards, SamplePackDialog, useCubeItems } from './CubeDraft';
import { CubeGrid, useDeviceState, type GridSize, type PlanInfo } from './CubeGrid';
import { UseCopiesDialog } from './UseCopiesDialog';
import { PullIntoDialog } from '../pull/PullIntoDialog';
import { resolveDecklist } from '../../decks/resolve';
import { cardType, elsewhereText, TYPE_ORDER } from '../../decks/building';
import { AddCardsBox } from './AddCardsBox';
import { DeckStatsPanel } from './DeckStatsPanel';
import { BrowseForDeck } from './BrowseForDeck';
import { DeckViewBar, DeckVisual, type DeckView } from './DeckVisual';
import { SampleHandDialog } from './SampleHand';
import type { GroupBy, SortBy } from '../../decks/visual';
import type { CachedCard } from '../../db/types';
import { priceChanges } from '../../prices/changes';
import type { SearchItem } from '../../search/matcher';
import { DECK_FORMATS, isCube } from './MyDecksScreen';
import { PreconPrintingsDialog } from '../complete/PreconPrintingsDialog';
import { binderName } from '../../storage/binders';

const COLOR_ORDER = ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Land'];
const COLOR_NAME: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

/** Cube sections, by color like CubeCobra: one color, multicolor, colorless, lands. */
function colorGroup(item: SearchItem): string {
  const colors = item.card?.colors ?? [];
  if (colors.length > 1) return 'Multicolor';
  if (colors.length === 1) return COLOR_NAME[colors[0]] ?? 'Colorless';
  return /Land/.test(item.card?.type_line ?? '') ? 'Land' : 'Colorless';
}

const mainType = (item: SearchItem) => cardType(item.card);

function RemoveDialog({ item, deck, onClose }: { item: SearchItem; deck: PullList; onClose: () => void }) {
  const toast = useToast();
  const { labelOf, bags, settings } = useCollection();
  const [qty, setQty] = useState(1);
  const e = item.entry;
  const originBag = e.originLocationType === 'bag' && bags.some((b) => b.id === e.originLocationId) ? labelOf(e.originLocationId!) : e.originLocationType === 'binder' ? binderName(settings, e.originLocationId ?? 'binder') : '';
  const go = async (dest: 'original' | 'inbox' | 'delete') => {
    await removeFromDeck(e.id, qty, dest);
    onClose();
    toast.show({
      message: dest === 'delete' ? `Removed ${qty} ${item.name} from your collection` : `${qty} ${item.name} → ${dest === 'original' && originBag ? originBag : 'Inbox'}`,
      action: { label: 'Undo', onClick: async () => void (await undoLast()) },
    });
  };
  return (
    <Dialog open onClose={onClose} title={`Take ${item.name} out of ${deck.name}`}>
      <div className="flex flex-col gap-3">
        {e.quantity > 1 && (
          <label className="flex items-center gap-3 text-sm">
            <span className="flex-1">Copies</span>
            <input type="number" className="input w-24" min={1} max={e.quantity} value={qty} onChange={(ev) => setQty(Math.max(1, Math.min(e.quantity, Number(ev.target.value) || 1)))} />
          </label>
        )}
        {originBag && (
          <button className="btn btn-primary" onClick={() => go('original')}>
            Back to {originBag}
          </button>
        )}
        <button className={`btn ${originBag ? '' : 'btn-primary'}`} onClick={() => go('inbox')}>
          To the Inbox (to bag later)
        </button>
        <button className="btn btn-danger" onClick={() => go('delete')}>
          <Icon name="trash" size={16} /> Remove from my collection (sold, traded)
        </button>
      </div>
    </Dialog>
  );
}

function AddNewCards({ deck }: { deck: PullList }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const add = async () => {
    setProgress({ done: 0, total: 0 });
    try {
      const r = await resolveDecklist(text, (done, total) => setProgress({ done, total }));
      const n = await addCardsToDeck(deck.id, r.cards, r.unresolved);
      setText('');
      toast.show({ message: `Added ${n} card${n === 1 ? '' : 's'}${r.unresolved.length ? `; not recognised: ${r.unresolved.map((u) => u.name).join(', ')}` : ''}`, tone: r.unresolved.length ? 'warn' : 'success' });
    } catch (e) {
      toast.show({ message: `Couldn't reach Scryfall: ${(e as Error).message}`, tone: 'error' });
    } finally {
      setProgress(null);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <textarea className="input min-h-[90px] py-2 font-mono text-sm" placeholder={'1 Sol Ring\n2 Swords to Plowshares'} aria-label="New cards to add" value={text} onChange={(e) => setText(e.target.value)} />
      {progress && progress.total > 0 && <ProgressBar value={progress.done} max={progress.total} label="Matching cards" />}
      <button className="btn btn-sm w-fit" disabled={!text.trim() || !!progress} onClick={add}>
        {progress ? <Spinner /> : <Icon name="plus" size={16} />} Add new cards
      </button>
    </div>
  );
}

export default function DeckDetailScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { pullLists, index, settings, labelOf, bags, wishes, cards: cardData, coverage } = useCollection();
  const deck = pullLists.find((p) => p.id === id);
  const planned = useMemo(() => wishes.filter((w) => w.locationId === id), [wishes, id]);
  const [removing, setRemoving] = useState<SearchItem | null>(null);
  const [adding, setAdding] = useState<'new' | 'plan' | 'browse' | null>(null);
  const [editing, setEditing] = useState(false);
  const [apart, setApart] = useState(false);
  const [printings, setPrintings] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [handOpen, setHandOpen] = useState(false);
  const [usingCopies, setUsingCopies] = useState(false);
  const [pullingList, setPullingList] = useState(false);
  const [name, setName] = useState('');
  const [format, setFormat] = useState('');

  const items = useMemo(() => index.items.filter((i) => i.entry.locationType === 'out' && i.entry.locationId === id), [index, id]);
  const plannedCards = useMemo(() => planned.map((w) => cardData.get(w.scryfallId)).filter((c): c is CachedCard => !!c), [planned, cardData]);
  // Commander(s): chosen on the deck, else the decklist's Commander section.
  const commanderNames = useMemo(() => {
    if (deck?.commander?.length) return deck.commander;
    const listed = new Set(
      (deck?.decklist ?? '')
        .split(/\n\s*\n/)
        .filter((block) => /^\s*commanders?\s*$/im.test(block.split('\n')[0] ?? ''))
        .flatMap((block) => block.split('\n').slice(1).map((l) => nameKey(l.replace(/^\s*\d+x?\s+/, '').replace(/\s*\(.*$/, '')))),
    );
    const all = [...items.map((i) => i.card), ...plannedCards].filter((c): c is CachedCard => !!c);
    const fromList = [...new Set(all.map((c) => c.name).filter((n) => listed.has(nameKey(n))).map(frontFace))];
    if (fromList.length || deck?.format !== 'Commander') return fromList;
    // A Commander deck you're building with no commander chosen yet: its legendary creature (the same one
    // the suggestions use), so it's listed as the commander and the color checks work.
    const legend = all.filter((c) => /Legendary/.test(c.card_faces?.[0]?.type_line ?? c.type_line ?? '') && /Creature|Planeswalker/.test(c.type_line ?? '')).map((c) => frontFace(c.name)).sort();
    return legend.length ? [legend[0]] : [];
  }, [deck?.commander, deck?.decklist, deck?.format, items, plannedCards]);
  // The commander's color identity (for "only cards in its colors"), when the commander is known.
  const identity = useMemo(() => {
    if (!commanderNames.length) return null;
    const want = new Set(commanderNames.map(nameKey));
    const found = [...items.map((i) => i.card), ...plannedCards].filter((c): c is CachedCard => !!c && want.has(nameKey(frontFace(c.name))));
    if (!found.length) return null;
    return ['W', 'U', 'B', 'R', 'G'].filter((x) => found.some((c) => (c.color_identity ?? []).includes(x)));
  }, [commanderNames, items, plannedCards]);
  // The deck with its plan, for the stats.
  const statRows = useMemo(() => [...items.map((i) => ({ card: i.card, quantity: i.entry.quantity, planned: false })), ...planned.map((w) => ({ card: cardData.get(w.scryfallId), quantity: w.quantity, planned: true }))], [items, planned, cardData]);
  const cube = deck ? isCube(deck) : false;
  const back = cube ? '/cubes' : '/my-decks';
  // A cube's cards include the ones planned for it, so a cube you're building can be drafted and viewed too.
  const cubeItems = useCubeItems(id).all;
  const draftable = useMemo(() => (cube ? cubeCards(cubeItems) : []), [cube, cubeItems]);
  const [cubeView, setCubeView] = useDeviceState<DeckView>('cube.view', () => (window.matchMedia?.('(min-width: 1024px)').matches ? 'grid' : 'list'));
  const [gridSize, setGridSize] = useDeviceState<GridSize>('cube.gridSize', () => 'L');
  const [deckView, setDeckView] = useDeviceState<DeckView>('deck.view', () => 'list');
  const [deckSize, setDeckSize] = useDeviceState<GridSize>('deck.size', () => 'M');
  const [groupBy, setGroupBy] = useDeviceState<GroupBy>(cube ? 'cube.groupBy' : 'deck.groupBy', () => (cube ? 'color' : 'mv'));
  const [sortBy, setSortBy] = useDeviceState<SortBy>('deck.sortBy', () => 'name');
  const view = cube ? cubeView : deckView;
  const size = cube ? gridSize : deckSize;
  // A cube's Pictures are its color sections (CubeGrid); everything else that isn't the list is DeckVisual.
  const grid = cube && cubeView === 'grid';
  const visual = view !== 'list';
  const itemById = useMemo(() => new Map(index.items.map((i) => [i.entry.id, i])), [index]);
  const planInfo: PlanInfo = (wish) => {
    const cov = coverage.get(wish.id);
    const tasked = !!cov?.spares.some((s) => s.pendingMove?.destType === 'out' && s.pendingMove.destId === id);
    const spare = cov?.spares.find((s) => !s.pendingMove) ?? cov?.spares[0];
    return { yours: cov?.covered ?? 0, where: spare ? itemById.get(spare.id)?.locationLabel : undefined, tasked, elsewhere: elsewhereText(cov, id, (d) => pullLists.find((p) => p.id === d)?.name ?? 'another deck') || undefined };
  };
  // Your own copies that could go in now (not already waiting in Tasks).
  const usable = planned.reduce((t, w) => {
    const cov = coverage.get(w.id);
    if (!cov?.covered) return t;
    const tasked = cov.spares.filter((s) => s.pendingMove?.destType === 'out' && s.pendingMove.destId === id).reduce((u, s) => u + s.pendingMove!.quantity, 0);
    return t + Math.max(0, cov.covered - tasked);
  }, 0);
  const groups = useMemo(() => {
    if (cube) {
      const map = new Map<string, SearchItem[]>();
      for (const i of items) map.set(colorGroup(i), [...(map.get(colorGroup(i)) ?? []), i]);
      return COLOR_ORDER.filter((t) => map.has(t)).map((t) => ({ type: t, items: map.get(t)!.sort((a, b) => (a.card?.cmc ?? 0) - (b.card?.cmc ?? 0) || a.name.localeCompare(b.name)) }));
    }
    const commanders = new Set(commanderNames.map(nameKey));
    const map = new Map<string, SearchItem[]>();
    for (const i of items) {
      const t = commanders.has(nameKey(i.name)) ? 'Commander' : mainType(i);
      map.set(t, [...(map.get(t) ?? []), i]);
    }
    return TYPE_ORDER.filter((t) => map.has(t)).map((t) => ({ type: t, items: map.get(t)!.sort((a, b) => a.name.localeCompare(b.name)) }));
  }, [items, commanderNames, cube]);

  if (!deck) {
    return (
      <div>
        <PageHeader title="Deck" back={() => navigate(-1)} />
        <EmptyState icon="deck" title="Deck not found" />
      </div>
    );
  }

  const cards = items.reduce((s, i) => s + i.entry.quantity, 0);
  const price = (i: SearchItem) => unitPrice(i.card, i.entry.finish, settings) ?? 0;
  const value = items.reduce((s, i) => s + price(i) * i.entry.quantity, 0);
  const week = priceChanges(items, settings, Date.now() - 7 * 864e5).reduce((s, c) => s + c.change * c.quantity, 0);
  const plannedCount = planned.reduce((s, w) => s + w.quantity, 0);
  const toGet = planned.reduce((s, w) => s + (coverage.get(w.id)?.short ?? w.quantity), 0);
  const fromBags = items.filter((i) => i.entry.originLocationType === 'bag' || i.entry.originLocationType === 'binder').reduce((s, i) => s + i.entry.quantity, 0);

  const viewBar =
    cubeItems.length > 0 ? (
      <DeckViewBar
        view={view}
        setView={cube ? setCubeView : setDeckView}
        groupBy={grid ? undefined : groupBy}
        setGroupBy={setGroupBy}
        sortBy={grid ? undefined : sortBy}
        setSortBy={setSortBy}
        size={size}
        setSize={cube ? setGridSize : setDeckSize}
      />
    ) : null;
  const pictures = visual && !grid && cubeItems.length > 0 ? <DeckVisual items={cubeItems} layout={view === 'stacks' ? 'stacks' : 'grid'} groupBy={groupBy} sortBy={sortBy} size={size} commanders={cube ? [] : commanderNames} planInfo={planInfo} /> : null;

  const copyList = async () => {
    const finish = (f: string) => (f === 'foil' ? ' *F*' : f === 'etched' ? ' *E*' : '');
    // The deck as planned: the cards in it, then the planned ones (any printing: just the name).
    const text = [
      ...groups.flatMap((g) => g.items.map((i) => `${i.entry.quantity} ${i.name} (${i.card?.set.toUpperCase()}) ${i.card?.collector_number}${finish(i.entry.finish)}`)),
      ...planned.map((w) => {
        const c = cardData.get(w.scryfallId);
        if (!c) return '';
        return w.anyPrinting ? `${w.quantity} ${c.name}` : `${w.quantity} ${c.name} (${c.set.toUpperCase()}) ${c.collector_number}${finish(w.finish)}`;
      }),
    ]
      .filter(Boolean)
      .join('\n');
    const ok = await copyText(text);
    toast.show({ message: ok ? 'Decklist copied' : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };

  return (
    <div>
      <PageHeader title={deck.name} back={() => navigate(back)}>
        <button
          className="btn btn-sm"
          onClick={() => {
            setName(deck.name);
            setFormat(deck.format ?? '');
            setEditing(true);
          }}
        >
          <Icon name="settings" size={16} /> Edit
        </button>
      </PageHeader>

      <div className="card mb-3 p-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-2xl font-bold tabular-nums">{cards}</span>
          <span className="text-sm text-muted">cards{deck.format ? ` · ${deck.format}` : ''}</span>
          <span className="font-semibold tabular-nums">{formatMoney(value, settings.currency)}</span>
          {Math.abs(week) >= 0.01 && (
            <span className={`text-sm tabular-nums ${week > 0 ? 'text-ok' : 'text-danger'}`}>
              {week > 0 ? '+' : '−'}
              {formatMoney(Math.abs(week), settings.currency)} this week
            </span>
          )}
        </div>
        {plannedCount > 0 && (
          <div className="mt-2">
            <ProgressBar value={cards} max={cards + plannedCount} label={`Building: ${cards} of ${plural(cards + plannedCount, 'card')} in the ${cube ? 'cube' : 'deck'}`} />
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="flex-1 text-xs text-muted">
                {plannedCount} planned: {plannedCount - toGet} in your collection{usable < plannedCount - toGet ? ` (${plannedCount - toGet - usable} already in Tasks)` : ''}, {toGet} to get.
                {usable > 0 && ' They stay in your bags until you pull them out.'}
              </p>
              {usable > 0 && (
                <button className="btn btn-primary" onClick={() => setUsingCopies(true)} title="Move your copies of the planned cards into the deck: now, or as Tasks to do bag by bag">
                  <Icon name="pull" size={18} /> Pull it all out ({usable})
                </button>
              )}
            </div>
          </div>
        )}
        {fromBags > 0 && <p className="mt-1 text-xs text-muted">{fromBags} of these came from your bags or Binder and remember where they go back.</p>}
        {deck.status === 'returned' && !cards && <p className="mt-1 text-sm text-muted">This deck has been taken apart.</p>}
        {cube && draftable.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link className="btn btn-sm btn-primary" to={`/cubes/${deck.id}/draft`}>
              <Icon name="layers" size={16} /> Draft it
            </Link>
            <button className="btn btn-sm" onClick={() => setSampling(true)}>
              <Icon name="cards" size={16} /> Sample pack
            </button>
            {!cards && <span className="text-xs text-muted">Uses the cards planned for the cube.</span>}
          </div>
        )}
        <div className="mt-3">
          <AddCardsBox deck={deck} planned={planned} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn btn-sm" onClick={() => setAdding(adding === 'browse' ? null : 'browse')} aria-pressed={adding === 'browse'} title="Search the cards you have to spare (in the commander's colors) and plan them">
            <Icon name="search" size={16} /> Browse my cards
          </button>
          <button className="btn btn-sm" onClick={() => setAdding(adding === 'plan' ? null : 'plan')} aria-pressed={adding === 'plan'} title="Paste a list of cards to plan (nothing moves)">
            <Icon name="list" size={16} /> Paste a list
          </button>
          <button className="btn btn-sm" onClick={() => setPullingList(true)} title="Paste a list of cards and move your copies in now (or as Tasks)">
            <Icon name="pull" size={16} /> Pull a list in now
          </button>
          <button className="btn btn-sm" onClick={() => setAdding(adding === 'new' ? null : 'new')} aria-pressed={adding === 'new'} title="Cards you just got that aren't in Bagkeeper yet">
            <Icon name="plus" size={16} /> New pickups
          </button>
          {!cube && cubeItems.length > 0 && (
            <button className="btn btn-sm" onClick={() => setHandOpen(true)} title="Draw opening hands from the deck (planned cards included)">
              <Icon name="cards" size={16} /> Sample hand
            </button>
          )}
          <button className="btn btn-sm" disabled={!cards && !plannedCount} onClick={copyList} title={plannedCount ? 'Copies the cards in the deck and the planned ones' : undefined}>
            <Icon name="copy" size={16} /> Copy list
          </button>
          <button className="btn btn-sm" disabled={!items.length && !planned.length} onClick={() => setPrintings(true)} title="Put the cards back on a preconstructed deck's printings (set, number, foil)">
            <Icon name="flip" size={16} /> Use a precon's printings
          </button>
          <button className="btn btn-sm" disabled={!cards} onClick={() => setApart(true)}>
            <Icon name="undo" size={16} /> Take apart
          </button>
          {!cards && (
            <button
              className="btn btn-sm btn-danger"
              onClick={async () => {
                if (plannedCount && !window.confirm(`Delete ${deck.name} and its plan of ${plural(plannedCount, 'card')}? (Undo brings it back.)`)) return;
                await deletePullList(deck.id);
                navigate(back);
                toast.show({ message: `Deleted ${deck.name}`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              }}
            >
              <Icon name="trash" size={16} /> Delete {cube ? 'cube' : 'deck'}
            </button>
          )}
        </div>
        {adding === 'new' && (
          <div className="mt-3 border-t border-line pt-3">
            <p className="mb-2 text-xs text-muted">Cards you're adding to the deck that aren't in Bagkeeper yet (new pickups).</p>
            <AddNewCards deck={deck} />
          </div>
        )}
        {adding === 'browse' && (
          <div className="mt-3 border-t border-line pt-3">
            <BrowseForDeck deck={deck} planned={planned} identity={cube ? null : identity} commander={commanderNames.join(' + ') || undefined} />
          </div>
        )}
        {adding === 'plan' && (
          <div className="mt-3 border-t border-line pt-3">
            <p className="mb-2 text-xs text-muted">Paste cards you want in the deck, owned or not (one per line, like “1 Sol Ring”). Nothing moves: the ones you own show where they are; the rest go on your wishlist until you get them.</p>
            <PlanCardsForm deck={deck} onDone={() => setAdding(null)} />
          </div>
        )}
      </div>

      {cube && viewBar}
      {grid && <p className="mb-2 hidden text-xs text-muted lg:block">Z blows up the card under the mouse (← → for the next card)</p>}
      {grid && <CubeGrid items={cubeItems} size={gridSize} planInfo={planInfo} />}
      {cube && pictures}

      {!cube && <DeckStatsPanel rows={statRows} format={deck.format} commanders={commanderNames} />}

      {!cube && viewBar}
      {!cube && pictures}

      {!visual && <PlannedCards deck={deck} planned={planned} commanders={commanderNames} />}

      {!cube && <SuggestedUpgrades deck={deck} deckItems={items} plannedCards={plannedCards} defaultCommanders={commanderNames} rows={statRows} />}

      {deck.missing.length > 0 && (
        <div className="card mb-3 border-warn/50 p-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="flex-1 font-medium text-warn">Not recognised ({deck.missing.length})</span>
            <button className="btn btn-sm btn-ghost" onClick={() => updateDeck(deck.id, { missing: [] })}>
              Dismiss
            </button>
          </div>
          <p className="mt-1 text-muted">{deck.missing.map((m) => `${m.quantity} ${m.name}`).join(' · ')}</p>
          <p className="mt-1 text-xs text-muted">Fix the spelling and add them with the search box above.</p>
        </div>
      )}

      {!visual && <div data-swipe="deck" data-swipe-title={deck.name}>{groups.map((g) => (
        <section key={g.type} className="mb-4">
          <h2 className="section-title mb-1.5">
            {g.type} · {g.items.reduce((s, i) => s + i.entry.quantity, 0)}
          </h2>
          <ul className="card divide-y divide-line">
            {g.items.map((i) => {
              const origin = i.entry.originLocationType === 'bag' && bags.some((b) => b.id === i.entry.originLocationId) ? labelOf(i.entry.originLocationId!) : i.entry.originLocationType === 'binder' ? binderName(settings, i.entry.originLocationId ?? 'binder') : undefined;
              return (
                <li key={i.entry.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="w-6 shrink-0 text-right font-semibold tabular-nums">{i.entry.quantity}</span>
                  <Link to={i.card ? `/card/${i.card.id}` : '#'} className="w-9 shrink-0" aria-label={`Open ${i.name}`}>
                    <CardImage card={i.card} name={i.name} lang={i.entry.language} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Link to={i.card ? `/card/${i.card.id}` : '#'} className="truncate font-medium hover:underline">
                        {i.name}
                      </Link>
                      <FoilMark finish={i.entry.finish} />
                      <LangMark language={i.entry.language} />
                    </div>
                    <div className="truncate text-xs text-muted">
                      {i.card?.set.toUpperCase()} #{i.card?.collector_number} · {formatMoney(price(i), settings.currency)}
                      {origin && <> · from {origin}</>}
                    </div>
                  </div>
                  <button className="icon-btn h-9 w-9 border border-line" aria-label={`Take ${i.name} out of the deck`} title="Take out of the deck" onClick={() => setRemoving(i)}>
                    <Icon name="minus" size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}</div>}
      {!items.length && !planned.length && deck.status !== 'returned' && (
        <EmptyState icon="deck" title="No cards in this deck yet">
          Search for cards above to plan them, owned or not. Nothing leaves your bags until you press Pull it all out.
        </EmptyState>
      )}

      {pullingList && <PullIntoDialog dest={{ type: 'out', id: deck.id }} onClose={() => setPullingList(false)} />}
      {usingCopies && <UseCopiesDialog deck={deck} planned={planned} onClose={() => setUsingCopies(false)} />}
      {sampling && <SamplePackDialog cube={draftable} onClose={() => setSampling(false)} />}
      {handOpen && <SampleHandDialog items={cubeItems} commanders={commanderNames} onClose={() => setHandOpen(false)} />}
      {removing && <RemoveDialog item={removing} deck={deck} onClose={() => setRemoving(null)} />}

      {printings && (
        <PreconPrintingsDialog
          place="in this deck"
          stacks={[...items.map((i) => ({ entry: i.entry, name: i.name })), ...planned.map((w) => ({ entry: w, name: cardData.get(w.scryfallId)?.name ?? '' })).filter((s) => s.name)]}
          onClose={() => setPrintings(false)}
        />
      )}
      <Dialog open={apart} onClose={() => setApart(false)} title={`Take ${deck.name} apart`}>
        <div className="flex flex-col gap-3 text-sm">
          <p>All {plural(cards, 'card')} leave the deck. Cards that came from a bag or the Binder can go back there; the rest go to the Inbox to be bagged.</p>
          <button
            className="btn btn-primary"
            onClick={async () => {
              const n = await returnDeck(deck.id, 'original');
              setApart(false);
              toast.show({ message: `${plural(n, 'card')} returned`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            Back to their bags (rest to the Inbox)
          </button>
          <button
            className="btn"
            onClick={async () => {
              const n = await returnDeck(deck.id, 'inbox');
              setApart(false);
              toast.show({ message: `${plural(n, 'card')} moved to the Inbox`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            All to the Inbox
          </button>
        </div>
      </Dialog>

      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        title="Edit deck"
        footer={
          <button
            className="btn btn-primary"
            disabled={!name.trim()}
            onClick={async () => {
              await updateDeck(deck.id, { name: name.trim(), format: format || undefined });
              setEditing(false);
            }}
          >
            Save
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Name
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Format
            <select className="select" value={format} onChange={(e) => setFormat(e.target.value)}>
              <option value="">—</option>
              {DECK_FORMATS.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
        </div>
      </Dialog>
    </div>
  );
}


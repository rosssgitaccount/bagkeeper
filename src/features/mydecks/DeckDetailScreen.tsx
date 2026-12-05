import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { addCardsToDeck, deletePullList, pullIntoDeck, removeFromDeck, returnDeck, updateDeck } from '../../db/repo';
import type { PullList } from '../../db/types';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark } from '../../components/LanguagePicker';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { copyText } from '../../lib/clipboard';
import { formatMoney, unitPrice } from '../../lib/format';
import { frontFace, nameKey, normalizeName } from '../../lib/text';
import { SuggestedUpgrades } from './SuggestedUpgrades';
import { PlanCardsForm, PlannedCards } from './PlannedCards';
import { cubeCards, SamplePackDialog, useCubeItems } from './CubeDraft';
import { CubeGrid, GRID_SIZES, useDeviceState, type GridSize, type PlanInfo } from './CubeGrid';
import { UseCopiesDialog } from './UseCopiesDialog';
import { PullIntoDialog } from '../pull/PullIntoDialog';
import { resolveDecklist } from '../../decks/resolve';
import { priceChanges } from '../../prices/changes';
import type { SearchItem } from '../../search/matcher';
import { DECK_FORMATS, isCube } from './MyDecksScreen';
import { binderName } from '../../storage/binders';

const TYPE_ORDER = ['Commander', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land', 'Other'];

const COLOR_ORDER = ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Land'];
const COLOR_NAME: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

/** Cube sections, by color like CubeCobra: one color, multicolor, colorless, lands. */
function colorGroup(item: SearchItem): string {
  const colors = item.card?.colors ?? [];
  if (colors.length > 1) return 'Multicolor';
  if (colors.length === 1) return COLOR_NAME[colors[0]] ?? 'Colorless';
  return /Land/.test(item.card?.type_line ?? '') ? 'Land' : 'Colorless';
}

function mainType(item: SearchItem): string {
  const t = item.card?.card_faces?.[0]?.type_line ?? item.card?.type_line ?? '';
  for (const k of TYPE_ORDER.slice(1, -1)) if (t.includes(k)) return k;
  return 'Other';
}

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

/** Find copies in the bags / Binder / Inbox and move them into the deck. */
function TakeFromCollection({ deck }: { deck: PullList }) {
  const { index } = useCollection();
  const toast = useToast();
  const [q, setQ] = useState('');
  const matches = useMemo(() => {
    const n = normalizeName(q);
    if (n.length < 2) return [];
    return index.items.filter((i) => i.entry.locationType !== 'out' && i.nameNorm.includes(n)).sort((a, b) => a.name.localeCompare(b.name) || a.locSort - b.locSort).slice(0, 8);
  }, [index, q]);
  return (
    <div className="flex flex-col gap-2">
      <input className="input" placeholder="Card name" aria-label="Find a card in your bags" value={q} onChange={(e) => setQ(e.target.value)} />
      {q.trim().length >= 2 && !matches.length && <p className="text-sm text-muted">You don't have that outside your decks.</p>}
      <ul className="flex flex-col">
        {matches.map((i) => (
          <li key={i.entry.id} className="flex items-center gap-2 border-b border-line/60 py-1.5 last:border-0">
            <span className="min-w-0 flex-1 truncate text-sm">
              {i.name} <FoilMark finish={i.entry.finish} /> <span className="text-xs text-muted">{i.card?.set.toUpperCase()} ×{i.entry.quantity}</span>
            </span>
            {i.entry.locationType === 'bag' ? <BagLabel size="sm" label={i.locationLabel} /> : <LocationChip label={i.locationLabel} />}
            <button
              className="btn btn-sm"
              onClick={async () => {
                await pullIntoDeck(deck.id, i.entry.id, 1);
                toast.show({ message: `${i.name} from ${i.locationLabel} → ${deck.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              }}
            >
              Take 1
            </button>
          </li>
        ))}
      </ul>
    </div>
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
      const n = await addCardsToDeck(deck.id, r.cards);
      if (r.unresolved.length) await updateDeck(deck.id, { missing: [...deck.missing, ...r.unresolved] });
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
  const [adding, setAdding] = useState<'bags' | 'new' | 'plan' | null>(null);
  const [editing, setEditing] = useState(false);
  const [apart, setApart] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [usingCopies, setUsingCopies] = useState(false);
  const [pullingList, setPullingList] = useState(false);
  const [name, setName] = useState('');
  const [format, setFormat] = useState('');

  const items = useMemo(() => index.items.filter((i) => i.entry.locationType === 'out' && i.entry.locationId === id), [index, id]);
  // Commander(s): chosen on the deck, else the decklist's Commander section.
  const commanderNames = useMemo(() => {
    if (deck?.commander?.length) return deck.commander;
    const listed = new Set(
      (deck?.decklist ?? '')
        .split(/\n\s*\n/)
        .filter((block) => /^\s*commanders?\s*$/im.test(block.split('\n')[0] ?? ''))
        .flatMap((block) => block.split('\n').slice(1).map((l) => nameKey(l.replace(/^\s*\d+x?\s+/, '').replace(/\s*\(.*$/, '')))),
    );
    return [...new Set(items.filter((i) => listed.has(nameKey(i.name))).map((i) => frontFace(i.name)))];
  }, [deck?.commander, deck?.decklist, items]);
  const cube = deck ? isCube(deck) : false;
  const back = cube ? '/cubes' : '/my-decks';
  // A cube's cards include the ones planned for it, so a cube you're building can be drafted and viewed too.
  const cubeItems = useCubeItems(id).all;
  const draftable = useMemo(() => (cube ? cubeCards(cubeItems) : []), [cube, cubeItems]);
  const [cubeView, setCubeView] = useDeviceState<'grid' | 'list'>('cube.view', () => (window.matchMedia?.('(min-width: 1024px)').matches ? 'grid' : 'list'));
  const [gridSize, setGridSize] = useDeviceState<GridSize>('cube.gridSize', () => 'L');
  const grid = cube && cubeView === 'grid';
  const itemById = useMemo(() => new Map(index.items.map((i) => [i.entry.id, i])), [index]);
  const planInfo: PlanInfo = (wish) => {
    const cov = coverage.get(wish.id);
    const tasked = !!cov?.spares.some((s) => s.pendingMove?.destType === 'out' && s.pendingMove.destId === id);
    const spare = cov?.spares.find((s) => !s.pendingMove) ?? cov?.spares[0];
    return { yours: cov?.covered ?? 0, where: spare ? itemById.get(spare.id)?.locationLabel : undefined, tasked };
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
  const plannedNames = planned.map((w) => cardData.get(w.scryfallId)?.name ?? '').filter(Boolean);
  const fromBags = items.filter((i) => i.entry.originLocationType === 'bag' || i.entry.originLocationType === 'binder').reduce((s, i) => s + i.entry.quantity, 0);

  const copyList = async () => {
    const text = groups.flatMap((g) => g.items.map((i) => `${i.entry.quantity} ${i.name} (${i.card?.set.toUpperCase()}) ${i.card?.collector_number}${i.entry.finish === 'foil' ? ' *F*' : i.entry.finish === 'etched' ? ' *E*' : ''}`)).join('\n');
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
            <ProgressBar value={cards} max={cards + plannedCount} label={`Building: ${cards} of ${cards + plannedCount} cards in the ${cube ? 'cube' : 'deck'}`} />
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="flex-1 text-xs text-muted">
                {plannedCount} planned: {plannedCount - toGet} in your collection, {toGet} to get.
              </p>
              {usable > 0 && (
                <button className="btn btn-sm btn-primary" onClick={() => setUsingCopies(true)}>
                  <Icon name="pull" size={16} /> Use my copies ({usable})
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
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn btn-sm" onClick={() => setAdding(adding === 'new' ? null : 'new')} aria-pressed={adding === 'new'}>
            <Icon name="plus" size={16} /> New cards
          </button>
          <button className="btn btn-sm" onClick={() => setPullingList(true)} title="Paste a list of cards: your copies come out of the bags, Inbox and binders">
            <Icon name="pull" size={16} /> Pull a list in
          </button>
          <button className="btn btn-sm" onClick={() => setAdding(adding === 'bags' ? null : 'bags')} aria-pressed={adding === 'bags'}>
            <Icon name="search" size={16} /> From my bags
          </button>
          <button className="btn btn-sm" onClick={() => setAdding(adding === 'plan' ? null : 'plan')} aria-pressed={adding === 'plan'}>
            <Icon name="heart" size={16} /> Plan cards
          </button>
          <button className="btn btn-sm" disabled={!cards} onClick={copyList}>
            <Icon name="copy" size={16} /> Copy list
          </button>
          <button className="btn btn-sm" disabled={!cards} onClick={() => setApart(true)}>
            <Icon name="undo" size={16} /> Take apart
          </button>
          {!cards && (
            <button
              className="btn btn-sm btn-danger"
              onClick={async () => {
                await deletePullList(deck.id);
                navigate(back);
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
        {adding === 'plan' && (
          <div className="mt-3 border-t border-line pt-3">
            <p className="mb-2 text-xs text-muted">Cards you want in the deck, owned or not. The ones you own show where they are; the rest go on your wishlist until you get them.</p>
            <PlanCardsForm deck={deck} />
          </div>
        )}
        {adding === 'bags' && (
          <div className="mt-3 border-t border-line pt-3">
            <p className="mb-2 text-xs text-muted">Move copies you already have into this deck. They remember their bag, so taking the deck apart puts them back.</p>
            <TakeFromCollection deck={deck} />
          </div>
        )}
      </div>

      {cube && cubeItems.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex gap-1" role="radiogroup" aria-label="View">
            {(['grid', 'list'] as const).map((v) => (
              <button key={v} role="radio" aria-checked={cubeView === v} className={`btn btn-sm ${cubeView === v ? 'btn-primary' : ''}`} onClick={() => setCubeView(v)}>
                <Icon name={v === 'grid' ? 'grid' : 'list'} size={16} /> {v === 'grid' ? 'Pictures' : 'List'}
              </button>
            ))}
          </div>
          {grid && (
            <label className="flex items-center gap-2 text-sm">
              Card size
              <select className="select h-9 min-h-[36px] py-0" value={gridSize} onChange={(e) => setGridSize(e.target.value as GridSize)}>
                {GRID_SIZES.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {grid && <span className="hidden text-xs text-muted lg:inline">Z blows up the card under the mouse (← → for the next card)</span>}
        </div>
      )}

      {grid && <CubeGrid items={cubeItems} size={gridSize} planInfo={planInfo} />}

      {!grid && <PlannedCards deck={deck} planned={planned} />}

      {!cube && <SuggestedUpgrades deck={deck} deckItems={items} plannedNames={plannedNames} defaultCommanders={commanderNames} />}

      {deck.missing.length > 0 && (
        <div className="card mb-3 border-warn/50 p-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="flex-1 font-medium text-warn">Not recognised ({deck.missing.length})</span>
            <button className="btn btn-sm btn-ghost" onClick={() => updateDeck(deck.id, { missing: [] })}>
              Dismiss
            </button>
          </div>
          <p className="mt-1 text-muted">{deck.missing.map((m) => `${m.quantity} ${m.name}`).join(' · ')}</p>
          <p className="mt-1 text-xs text-muted">Fix the spelling and add them with New cards.</p>
        </div>
      )}

      {!grid && groups.map((g) => (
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
      ))}
      {!items.length && !planned.length && deck.status !== 'returned' && (
        <EmptyState icon="deck" title="No cards in this deck yet">
          Add new cards, move some from your bags, or plan cards you don't have yet.
        </EmptyState>
      )}

      {pullingList && <PullIntoDialog dest={{ type: 'out', id: deck.id }} onClose={() => setPullingList(false)} />}
      {usingCopies && <UseCopiesDialog deck={deck} planned={planned} onClose={() => setUsingCopies(false)} />}
      {sampling && <SamplePackDialog cube={draftable} onClose={() => setSampling(false)} />}
      {removing && <RemoveDialog item={removing} deck={deck} onClose={() => setRemoving(null)} />}

      <Dialog open={apart} onClose={() => setApart(false)} title={`Take ${deck.name} apart`}>
        <div className="flex flex-col gap-3 text-sm">
          <p>All {cards} cards leave the deck. Cards that came from a bag or the Binder can go back there; the rest go to the Inbox to be bagged.</p>
          <button
            className="btn btn-primary"
            onClick={async () => {
              const n = await returnDeck(deck.id, 'original');
              setApart(false);
              toast.show({ message: `${n} cards returned`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
            }}
          >
            Back to their bags (rest to the Inbox)
          </button>
          <button
            className="btn"
            onClick={async () => {
              const n = await returnDeck(deck.id, 'inbox');
              setApart(false);
              toast.show({ message: `${n} cards moved to the Inbox`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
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


import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import type { CachedCard } from '../../db/types';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { CardImage } from '../../components/CardImage';
import { ColorDot } from '../../components/ManaCost';
import { Dialog } from '../../components/Dialog';
import { FilterChips } from '../../components/FilterChips';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { copyText } from '../../lib/clipboard';
import { plural, usdPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { cubeOrder, finishDraft, fitPackSize, makePick, poolColors, samplePack, SECTIONS, sectionOf, startDraft, type BotMode, type DraftCard, type DraftState } from '../../decks/draft';

const COLOR_LABEL: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

/** A cube's cards: the ones in it, plus the ones planned for it (a cube you're building). */
export function useCubeItems(id: string): { owned: SearchItem[]; planned: SearchItem[]; all: SearchItem[] } {
  const { index, wishes, cards } = useCollection();
  return useMemo(() => {
    const owned = index.items.filter((i) => i.entry.locationType === 'out' && i.entry.locationId === id);
    const planned = wishes
      .filter((e) => e.locationId === id)
      .map((entry) => {
        const card = cards.get(entry.scryfallId);
        return { entry, card, name: card?.name ?? '', nameNorm: (card?.name ?? '').toLowerCase(), groupKey: card?.oracle_id ?? entry.scryfallId, locationLabel: 'Planned', locSort: 0 } as SearchItem;
      });
    return { owned, planned, all: [...owned, ...planned] };
  }, [index, wishes, cards, id]);
}

/** Every copy in the cube as a draftable card. */
export function cubeCards(items: SearchItem[]): DraftCard[] {
  const out: DraftCard[] = [];
  for (const i of items) {
    for (let n = 0; n < i.entry.quantity; n++) {
      out.push({
        key: `${i.entry.id}:${n}`,
        scryfallId: i.entry.scryfallId,
        name: i.name,
        colors: i.card?.colors ?? [],
        typeLine: i.card?.card_faces?.[0]?.type_line ?? i.card?.type_line ?? '',
        cmc: i.card?.cmc ?? 0,
        price: usdPrice(i.card, i.entry.finish) ?? 0,
        planned: i.entry.locationType === 'wish' || undefined,
      });
    }
  }
  return out;
}

function CardTile({ card, cards, onClick, selected, label }: { card: DraftCard; cards: Map<string, CachedCard>; onClick?: () => void; selected?: boolean; label?: string }) {
  const c = cards.get(card.scryfallId);
  const img = <CardImage card={c} name={card.name} />;
  return onClick ? (
    <button type="button" className={`block w-full rounded-[4.75%] transition ${selected ? 'ring-4 ring-accent' : 'hover:ring-2 hover:ring-accent/60'}`} onClick={onClick} aria-pressed={selected} aria-label={label ?? card.name}>
      {img}
    </button>
  ) : (
    <Link to={c ? `/card/${c.id}` : '#'} className="block" aria-label={card.name}>
      {img}
    </Link>
  );
}

/** A random pack from the cube, to get a feel for it. */
export function SamplePackDialog({ cube, onClose }: { cube: DraftCard[]; onClose: () => void }) {
  const { cards } = useCollection();
  const [size, setSize] = useState(Math.min(15, cube.length));
  const [pack, setPack] = useState(() => cubeOrder(samplePack(cube, size)));
  const deal = (n = size) => setPack(cubeOrder(samplePack(cube, n)));
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="A sample pack"
      footer={
        <>
          <label className="flex items-center gap-2 text-sm">
            Cards
            <select className="select py-0" value={size} onChange={(e) => (setSize(Number(e.target.value)), deal(Number(e.target.value)))}>
              {[9, 10, 11, 12, 13, 14, 15, 16, 20].filter((n) => n <= cube.length).map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary flex-1" onClick={() => deal()}>
            <Icon name="layers" size={18} /> Another pack
          </button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {pack.map((c) => (
          <CardTile key={c.key} card={c} cards={cards} />
        ))}
      </div>
    </Dialog>
  );
}

function Curve({ pool }: { pool: DraftCard[] }) {
  const spells = pool.filter((c) => !/Land/.test(c.typeLine));
  const buckets = [0, 1, 2, 3, 4, 5, 6].map((n) => spells.filter((c) => (n === 6 ? c.cmc >= 6 : Math.floor(c.cmc) === n)).length);
  const max = Math.max(1, ...buckets);
  return (
    <div className="flex items-end gap-1" aria-label={`Mana curve: ${buckets.map((b, i) => `${i === 6 ? '6+' : i}: ${b}`).join(', ')}`}>
      {buckets.map((b, i) => (
        <div key={i} className="flex w-7 flex-col items-center gap-0.5">
          <span className="text-[10px] tabular-nums text-muted">{b || ''}</span>
          <div className="w-full rounded-t bg-accent/70" style={{ height: `${(b / max) * 48 + 2}px` }} />
          <span className="text-[10px] text-muted">{i === 6 ? '6+' : i}</span>
        </div>
      ))}
    </div>
  );
}

function PoolView({ pool, cards, title }: { pool: DraftCard[]; cards: Map<string, CachedCard>; title: string }) {
  const colors = poolColors(pool);
  const sections = SECTIONS.map((s) => ({ s, list: cubeOrder(pool.filter((c) => sectionOf(c) === s)) })).filter((x) => x.list.length);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-end gap-4">
        <div>
          <div className="font-semibold">{title}</div>
          <div className="flex items-center gap-1 text-sm text-muted">
            {colors.map((c) => (
              <ColorDot key={c} color={c} />
            ))}
            {colors.map((c) => COLOR_LABEL[c]).join('-') || 'No colors yet'} · {plural(pool.length, 'card')}
          </div>
        </div>
        <Curve pool={pool} />
      </div>
      {sections.map(({ s, list }) => (
        <section key={s} className="mb-3">
          <h3 className="section-title mb-1">
            {s} · {list.length}
          </h3>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-8">
            {list.map((c) => (
              <CardTile key={c.key} card={c} cards={cards} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function Setup({ cubeSize, onStart }: { cubeSize: number; onStart: (o: { seats: number; packs: number; packSize: number; botMode: BotMode; autoYou: boolean; forceColors: string[] }) => void }) {
  const [seats, setSeats] = useState(8);
  const [packs, setPacks] = useState(3);
  const [packSize, setPackSize] = useState(15);
  const [botMode, setBotMode] = useState<BotMode>('smart');
  const [force, setForce] = useState<string[]>([]);
  const fits = fitPackSize(cubeSize, seats, packs, packSize);
  return (
    <div className="card flex flex-col gap-4 p-4">
      <div className="grid grid-cols-3 gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Players
          <select className="select" value={seats} onChange={(e) => setSeats(Number(e.target.value))}>
            {[2, 3, 4, 5, 6, 7, 8, 10, 12].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Packs each
          <select className="select" value={packs} onChange={(e) => setPacks(Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Cards a pack
          <select className="select" value={packSize} onChange={(e) => setPackSize(Number(e.target.value))}>
            {[9, 11, 12, 13, 14, 15, 16, 20].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="-mt-2 text-xs text-muted">
        {fits < packSize
          ? fits > 0
            ? `Your cube has ${cubeSize} cards: enough for packs of ${fits}.`
            : `Your cube has ${cubeSize} cards: not enough for this many players and packs.`
          : `Uses ${seats * packs * packSize} of the cube's ${cubeSize} cards.`}
      </p>
      <label className="flex flex-col gap-1 text-sm font-medium">
        The other players
        <select className="select" value={botMode} onChange={(e) => setBotMode(e.target.value as BotMode)}>
          <option value="smart">Take the best card in their colors</option>
          <option value="random">Take a random card</option>
        </select>
        <span className="text-xs font-normal text-muted">They're played by the computer. “Best” goes by price, a rough stand-in for power.</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={!fits} onClick={() => onStart({ seats, packs, packSize, botMode, autoYou: false, forceColors: [] })}>
          <Icon name="layers" size={18} /> Start drafting
        </button>
      </div>
      <div className="border-t border-line pt-3">
        <div className="mb-1 text-sm font-medium">Or let the computer draft your seat too</div>
        <div className="mb-2 text-xs text-muted">Optionally forcing colors:</div>
        <FilterChips
          label="Force colors"
          options={Object.entries(COLOR_LABEL).map(([v, l]) => ({ value: v, label: <><ColorDot color={v} /> {l}</> }))}
          selected={force}
          onChange={setForce}
        />
        <button className="btn mt-2" disabled={!fits} onClick={() => onStart({ seats, packs, packSize, botMode, autoYou: true, forceColors: force })}>
          Draft it for me
        </button>
      </div>
    </div>
  );
}

/** Draft the cube against computer players, then see the decks and what to pull from the cube. */
export default function CubeDraftScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { pullLists, cards } = useCollection();
  const deck = pullLists.find((p) => p.id === id);
  const { all: items } = useCubeItems(id);
  const cube = useMemo(() => cubeCards(items), [items]);
  const [state, setState] = useSessionState<DraftState | null>(`draft.${id}`, null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState(0);
  const [pulled, setPulled] = useSessionState<string[]>(`draft.${id}.pulled`, []);
  const [restart, setRestart] = useState(false);

  if (!deck) {
    return (
      <div>
        <PageHeader title="Draft" back={() => navigate('/cubes')} />
        <EmptyState icon="deck" title="Cube not found" />
      </div>
    );
  }
  const back = () => navigate(`/cubes/${id}`);

  if (!state) {
    return (
      <div>
        <PageHeader title={`Draft ${deck.name}`} back={back} />
        {cube.length < 8 ? (
          <EmptyState icon="deck" title="Not enough cards in this cube">
            Add cards to the cube first.
          </EmptyState>
        ) : (
          <Setup
            cubeSize={cube.length}
            onStart={(o) => {
              setPulled([]);
              setView(0);
              setState(startDraft(cube, o));
            }}
          />
        )}
      </div>
    );
  }

  const header = (
    <PageHeader title={`Draft ${deck.name}`} back={back}>
      <button className="btn btn-sm" onClick={() => setRestart(true)}>
        New draft
      </button>
    </PageHeader>
  );
  const restartDialog = (
    <Dialog
      open={restart}
      onClose={() => setRestart(false)}
      title="Start a new draft?"
      footer={
        <button
          className="btn btn-primary"
          onClick={() => {
            setState(null);
            setRestart(false);
          }}
        >
          New draft
        </button>
      }
    >
      <p className="text-sm">This draft{state.done ? "'s picks" : ''} will be cleared.</p>
    </Dialog>
  );

  if (!state.done) {
    const pack = state.holding[0];
    const sel = pack.find((c) => c.key === selected);
    const pickIt = (key: string) => {
      const i = pack.findIndex((c) => c.key === key);
      if (i < 0) return;
      setState(makePick(state, i));
      setSelected(null);
    };
    return (
      <div>
        {header}
        <div className="sticky top-[44px] z-10 -mx-4 mb-3 flex flex-wrap items-center gap-2 bg-bg px-4 py-2 min-[900px]:top-0">
          <span className="font-semibold">
            Pack {state.round + 1} of {state.options.packs} · pick {state.pick + 1}
          </span>
          <span className="text-sm text-muted">passing {state.round % 2 === 0 ? 'left' : 'right'}</span>
          <span className="flex-1" />
          <button className="btn btn-sm btn-primary" disabled={!sel} onClick={() => sel && pickIt(sel.key)}>
            {sel ? `Pick ${sel.name}` : 'Tap a card, then pick it'}
          </button>
          <button className="btn btn-sm" onClick={() => {
              // Stay in the two colors you've picked most (once there are a few picks); before that, just draft well.
              const yours = poolColors(state.pools[0]);
              setState(finishDraft({ ...state, options: { ...state.options, forceColors: state.pools[0].length >= 5 && yours.length === 2 ? yours : [] } }));
            }}>
            Finish for me
          </button>
        </div>
        <div className="mb-5 grid grid-cols-3 gap-2 sm:grid-cols-5">
          {cubeOrder(pack).map((c) => (
            <div key={c.key} onDoubleClick={() => pickIt(c.key)}>
              <CardTile card={c} cards={cards} selected={selected === c.key} onClick={() => setSelected(selected === c.key ? null : c.key)} label={`${c.name}${selected === c.key ? ' (selected)' : ''}`} />
            </div>
          ))}
        </div>
        <p className="-mt-3 mb-4 text-xs text-muted">Tap a card to choose it (tap Pick, or double-tap the card). Finish for me drafts the rest for you in the colors you've picked most.</p>
        {state.pools[0].length > 0 && <PoolView pool={state.pools[0]} cards={cards} title="Your picks" />}
        {restartDialog}
      </div>
    );
  }

  const pool = state.pools[view] ?? [];
  const mine = cubeOrder(state.pools[0]);
  const copyPool = async () => {
    const ok = await copyText(mine.map((c) => `1 ${c.name}`).join('\n'));
    toast.show({ message: ok ? `Copied ${plural(mine.length, 'card')}` : "Couldn't copy", tone: ok ? 'success' : 'error' });
  };
  return (
    <div>
      {header}
      <p className="mb-3 text-sm text-muted">
        Draft done: {state.options.seats} players, {state.options.packs} packs of {state.options.packSize}.
      </p>
      <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Players">
        {state.pools.map((p, i) => (
          <button key={i} role="tab" aria-selected={view === i} aria-pressed={view === i} className="chip shrink-0" onClick={() => setView(i)}>
            {i === 0 ? 'You' : `Player ${i + 1}`}
            <span className="ml-1 inline-flex gap-0.5">
              {poolColors(p).map((c) => (
                <ColorDot key={c} color={c} />
              ))}
            </span>
          </button>
        ))}
      </div>
      <div className="card mb-4 p-3">
        <PoolView pool={pool} cards={cards} title={view === 0 ? 'Your pool' : `Player ${view + 1}'s pool`} />
      </div>

      <section className="mb-6">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <h2 className="section-title flex-1">Pull your picks from the cube · {pulled.length}/{mine.length}</h2>
          <button className="btn btn-sm" onClick={copyPool}>
            <Icon name="copy" size={16} /> Copy list
          </button>
        </div>
        <p className="mb-1.5 text-xs text-muted">In the cube's order (by color, then mana value), so you can go through the box once.</p>
        <ul className="card divide-y divide-line">
          {mine.map((c) => (
            <li key={c.key}>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={pulled.includes(c.key)} onChange={() => setPulled(pulled.includes(c.key) ? pulled.filter((k) => k !== c.key) : [...pulled, c.key])} />
                <span className={`flex-1 ${pulled.includes(c.key) ? 'text-muted line-through' : ''}`}>{c.name}</span>
                <span className="text-xs text-muted">{c.planned ? 'planned, not in your collection yet · ' : ''}{sectionOf(c)}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
      {restartDialog}
    </div>
  );
}


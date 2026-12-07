import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCollection, useOnline, useSessionState } from '../../db/hooks';
import { createDeck } from '../../db/repo';
import { PageHeader } from '../../components/EmptyState';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { readFileText } from '../../lib/download';
import { formatMoney, unitPrice, plural } from '../../lib/format';
import { resolveDecklist } from '../../decks/resolve';
import { priceChanges } from '../../prices/changes';
import { cubeCobraId, deckPath, isCube } from '../../decks/cube';
export { cubeCobraId, deckPath, isCube };

export const DECK_FORMATS = ['Commander', 'Standard', 'Pioneer', 'Modern', 'Legacy', 'Vintage', 'Pauper', 'Brawl', 'Casual', 'Cube'];

async function fetchCubeCobra(id: string): Promise<string> {
  const res = await fetch(`https://cubecobra.com/cube/api/cubelist/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(res.status === 404 ? 'CubeCobra has no cube with that ID' : `CubeCobra answered ${res.status}`);
  const text = await res.text();
  if (!text.trim() || /<html/i.test(text)) throw new Error('CubeCobra has no cube with that ID');
  return text;
}

function AddDeckForm({ onCancel, cube }: { onCancel?: () => void; cube?: boolean }) {
  const navigate = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const [name, setName] = useState('');
  const [format, setFormat] = useState(cube ? 'Cube' : 'Commander');
  const [cubeLink, setCubeLink] = useState('');
  const [cubeLoading, setCubeLoading] = useState(false);
  const kind = cube ? 'cube' : 'deck';
  const loadCube = async () => {
    const id = cubeCobraId(cubeLink);
    if (!id) return setError('That doesn’t look like a CubeCobra link or cube ID.');
    setError('');
    setCubeLoading(true);
    try {
      const text = await fetchCubeCobra(id);
      setDecklist(text);
      if (!name.trim()) setName(id);
    } catch (e) {
      setError(`Couldn't load it from CubeCobra: ${(e as Error).message}`);
    } finally {
      setCubeLoading(false);
    }
  };
  const [decklist, setDecklist] = useState('');
  const [building, setBuilding] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');

  const add = async () => {
    setError('');
    if (building && !decklist.trim()) {
      const deck = await createDeck({ name, format, decklist: '', cards: [], building: true });
      navigate(deckPath(deck));
      return;
    }
    setProgress({ done: 0, total: 0 });
    try {
      const r = await resolveDecklist(decklist, (done, total) => setProgress({ done, total }));
      if (!r.cards.length) {
        setError("None of those cards were recognised. Use one card per line, like \"1 Sol Ring\".");
        return;
      }
      const deck = await createDeck({ name, format, decklist, cards: r.cards, missing: r.unresolved, building });
      const n = r.cards.reduce((s, c) => s + c.quantity, 0);
      toast.show({
        message: `${building ? 'Planned' : 'Added'} ${deck.name}: ${plural(n, 'card')}${r.unresolved.length ? `. ${r.unresolved.length} line${r.unresolved.length === 1 ? '' : 's'} not recognised: ${r.unresolved.map((u) => u.name).join(', ')}` : ''}`,
        tone: r.unresolved.length ? 'warn' : 'success',
        duration: r.unresolved.length ? 12000 : 5000,
      });
      navigate(deckPath(deck));
    } catch (e) {
      setError(`Couldn't reach Scryfall: ${(e as Error).message}`);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="card mb-4 flex flex-col gap-3 p-4">
      <h2 className="font-semibold">Add a {kind}</h2>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Where its cards come from">
        <button type="button" role="radio" aria-checked={building} className={`card p-3 text-left text-sm ${building ? 'border-accent bg-accent/10' : ''}`} onClick={() => setBuilding(true)}>
          <div className="font-semibold">From cards I own (or want)</div>
          <div className="mt-0.5 text-muted">The list can be incomplete or include cards you don't have. Your copies are found in your bags and binders and stay there while you build (<b>Pull it all out</b> moves them in when you are ready); the rest go on your wishlist.</div>
        </button>
        <button type="button" role="radio" aria-checked={!building} className={`card p-3 text-left text-sm ${!building ? 'border-accent bg-accent/10' : ''}`} onClick={() => setBuilding(false)}>
          <div className="font-semibold">New cards, not in Bagkeeper yet</div>
          <div className="mt-0.5 text-muted">A {kind} you have in paper whose cards aren't in your collection: they're added to it, as being in this {kind}.</div>
        </button>
      </div>
      <p className="text-sm text-muted">
        {building ? (
          <>Paste the list (or load it{cube ? ' from CubeCobra' : ''}), or leave it empty and add cards as you go. Nothing moves until you say so.</>
        ) : (
          <>
            Paste its list ({cube ? 'from CubeCobra or plain text, one card per line' : 'from Moxfield, Archidekt, MTGO, Arena or plain text'}). Search shows its cards as <span className="font-mono">Deck: {name || 'name'}</span>.{!cube && <> To build a deck from cards in your bags, use a pull list and then <b>Keep as deck</b>.</>}
          </>
        )}
      </p>
      <div className={`grid gap-3 ${cube ? '' : 'sm:grid-cols-[1fr_auto]'}`}>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {cube ? 'Cube name' : 'Deck name'}
          <input className="input" placeholder={cube ? 'e.g. Pauper cube' : 'e.g. Edgar vampires'} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!cube && (
          <label className="flex flex-col gap-1 text-sm font-medium">
            Format
            <select className="select" value={format} onChange={(e) => setFormat(e.target.value)}>
              {DECK_FORMATS.filter((f) => f !== 'Cube').map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {cube && (
        <div className="flex flex-col gap-1 text-sm font-medium">
          <label htmlFor="cubecobra">From CubeCobra</label>
          <div className="flex gap-2">
            <input id="cubecobra" className="input" placeholder="cubecobra.com/cube/list/… or the cube ID" value={cubeLink} onChange={(e) => setCubeLink(e.target.value)} />
            <button type="button" className="btn shrink-0" disabled={!cubeLink.trim() || cubeLoading} onClick={loadCube}>
              {cubeLoading ? <Spinner /> : <Icon name="import" size={16} />} Load list
            </button>
          </div>
          <span className="text-xs font-normal text-muted">Fills in the list below; you can still edit it before adding.</span>
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm font-medium">
        {cube ? `Card list${decklist.trim() ? ` (${decklist.trim().split(/\n+/).length} lines)` : ''}` : 'Decklist'}
        <textarea className="input min-h-[200px] py-2 font-mono text-sm" placeholder={cube ? 'Black Lotus\nLightning Bolt\nSwords to Plowshares' : '1 Edgar Markov\n1 Sol Ring\n1 Blood Crypt (RNA) 245 *F*'} value={decklist} onChange={(e) => setDecklist(e.target.value)} />
      </label>
      <label className="btn btn-sm w-fit cursor-pointer">
        <Icon name="import" size={16} /> Load .txt file
        <input type="file" accept=".txt,.dek,.csv,text/plain" className="hidden" onChange={async (e) => e.target.files?.[0] && setDecklist(await readFileText(e.target.files[0]))} />
      </label>
      {progress && progress.total > 0 && <ProgressBar value={progress.done} max={progress.total} label="Matching cards" />}
      {error && <p className="text-sm text-danger">{error}</p>}
      {!online && <p className="text-sm text-warn">You're offline. Matching cards needs Scryfall unless they're already in your collection.</p>}
      <div className="flex gap-2">
        {onCancel && (
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn btn-primary" disabled={!!progress || (!decklist.trim() && !(building && name.trim()))} onClick={add}>
          {progress ? <Spinner /> : null} {building ? 'Start building' : `Add ${kind}`}
        </button>
      </div>
    </div>
  );
}

type DeckSort = 'name' | 'recent' | 'closest' | 'cost';

export default function MyDecksScreen({ cubes }: { cubes?: boolean }) {
  const { pullLists, index, settings, wishes, coverage, cards: cardCache } = useCollection();
  const [sort, setSort] = useSessionState<DeckSort>(cubes ? 'cubes.sort' : 'mydecks.sort', 'name');
  const [showForm, setShowForm] = useState(false);

  const stats = useMemo(() => {
    const byDeck = new Map<string, { cards: number; value: number; week: number; planned: number; toGet: number; cost: number; touched: number }>();
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    for (const d of pullLists) {
      if (d.kind !== 'deck' || isCube(d) !== !!cubes) continue;
      const items = index.items.filter((i) => i.entry.locationType === 'out' && i.entry.locationId === d.id);
      const cards = items.reduce((s, i) => s + i.entry.quantity, 0);
      const value = items.reduce((s, i) => s + (unitPrice(i.card, i.entry.finish, settings) ?? 0) * i.entry.quantity, 0);
      const week = priceChanges(items, settings, weekAgo).reduce((s, c) => s + c.change * c.quantity, 0);
      const plan = wishes.filter((w) => w.locationId === d.id);
      let planned = 0;
      let toGet = 0;
      let cost = 0;
      let touched = d.updatedAt ?? d.createdAt;
      for (const w of plan) {
        const short = coverage.get(w.id)?.short ?? w.quantity;
        planned += w.quantity;
        toGet += short;
        cost += short * (unitPrice(cardCache.get(w.scryfallId), w.finish, settings) ?? 0);
        touched = Math.max(touched, w.updatedAt ?? 0);
      }
      for (const i of items) touched = Math.max(touched, i.entry.updatedAt ?? 0);
      byDeck.set(d.id, { cards, value, week, planned, toGet, cost, touched });
    }
    return byDeck;
  }, [pullLists, cubes, index, settings, wishes, coverage, cardCache]);

  const decks = useMemo(() => {
    const list = pullLists.filter((p) => stats.has(p.id));
    const st = (id: string) => stats.get(id)!;
    // Taken-apart decks go last, whatever the sort.
    return list.sort(
      (a, b) =>
        Number(a.status === 'returned') - Number(b.status === 'returned') ||
        (sort === 'recent'
          ? st(b.id).touched - st(a.id).touched
          : sort === 'closest'
            ? Number(!st(a.id).planned) - Number(!st(b.id).planned) || st(a.id).toGet - st(b.id).toGet
            : sort === 'cost'
              ? Number(!st(a.id).planned) - Number(!st(b.id).planned) || st(a.id).cost - st(b.id).cost
              : 0) ||
        a.name.localeCompare(b.name),
    );
  }, [pullLists, stats, sort]);

  return (
    <div>
      <PageHeader title={cubes ? 'Cubes' : 'My decks'}>
        {!showForm && decks.length > 0 && (
          <button className="btn btn-sm btn-primary" onClick={() => setShowForm(true)}>
            <Icon name="plus" size={16} /> {cubes ? 'Add cube' : 'Add deck'}
          </button>
        )}
      </PageHeader>
      {(showForm || decks.length === 0) && <AddDeckForm key={cubes ? 'cube' : 'deck'} cube={cubes} onCancel={decks.length ? () => setShowForm(false) : undefined} />}
      {decks.length > 1 && (
        <div className="mb-2 flex justify-end">
          <select className="select h-9 min-h-[36px] w-auto py-0 text-sm" aria-label={`Sort ${cubes ? 'cubes' : 'decks'}`} value={sort} onChange={(e) => setSort(e.target.value as DeckSort)}>
            <option value="name">By name</option>
            <option value="recent">Recently changed</option>
            <option value="closest">Fewest cards to get</option>
            <option value="cost">Cheapest to finish</option>
          </select>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {decks.map((d) => {
          const s = stats.get(d.id);
          const planned = s?.planned ?? 0;
          const toGet = s?.toGet ?? 0;
          return (
            <li key={d.id}>
              <Link to={deckPath(d)} className="card flex items-center gap-3 p-3 hover:bg-raised">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">
                  <Icon name="deck" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{d.name}</div>
                  <div className="truncate text-xs text-muted">
                    {[
                      cubes ? '' : d.format,
                      planned ? `Building: ${s?.cards ?? 0} of ${plural((s?.cards ?? 0) + planned, 'card')}${toGet ? `, ${toGet} to get${s?.cost ? ` (about ${formatMoney(s.cost, settings.currency)})` : ''}` : ''}` : d.status === 'returned' ? 'taken apart' : `${plural(s?.cards ?? 0, 'card')}`,
                      formatMoney(s?.value ?? 0, settings.currency),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    {s && Math.abs(s.week) >= 0.01 && (
                      <span className={s.week > 0 ? 'text-ok' : 'text-danger'}>
                        {' '}
                        · {s.week > 0 ? '+' : '−'}
                        {formatMoney(Math.abs(s.week), settings.currency)} this week
                      </span>
                    )}
                  </div>
                </div>
                {planned > 0 && planned > toGet && (
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${toGet ? 'bg-raised text-muted' : 'bg-ok/15 text-ok'}`} title={toGet ? 'Planned cards you own, ready to pull' : 'You own every planned card'}>
                    {toGet ? `${planned - toGet} ready` : 'Ready to pull'}
                  </span>
                )}
                <Icon name="next" className="text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

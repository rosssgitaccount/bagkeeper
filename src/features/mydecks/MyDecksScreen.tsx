import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCollection, useOnline } from '../../db/hooks';
import { createDeck } from '../../db/repo';
import { PageHeader } from '../../components/EmptyState';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { readFileText } from '../../lib/download';
import { formatMoney, unitPrice } from '../../lib/format';
import { resolveDecklist } from '../../decks/resolve';
import { priceChanges } from '../../prices/changes';

export const DECK_FORMATS = ['Commander', 'Standard', 'Pioneer', 'Modern', 'Legacy', 'Vintage', 'Pauper', 'Brawl', 'Casual'];

function AddDeckForm({ onCancel }: { onCancel?: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const [name, setName] = useState('');
  const [format, setFormat] = useState('Commander');
  const [decklist, setDecklist] = useState('');
  const [building, setBuilding] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');

  const add = async () => {
    setError('');
    if (building && !decklist.trim()) {
      const deck = await createDeck({ name, format, decklist: '', cards: [], building: true });
      navigate(`/my-decks/${deck.id}`);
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
        message: `${building ? 'Planned' : 'Added'} ${deck.name}: ${n} cards${r.unresolved.length ? `. ${r.unresolved.length} line${r.unresolved.length === 1 ? '' : 's'} not recognised: ${r.unresolved.map((u) => u.name).join(', ')}` : ''}`,
        tone: r.unresolved.length ? 'warn' : 'success',
        duration: r.unresolved.length ? 12000 : 5000,
      });
      navigate(`/my-decks/${deck.id}`);
    } catch (e) {
      setError(`Couldn't reach Scryfall: ${(e as Error).message}`);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="card mb-4 flex flex-col gap-3 p-4">
      <h2 className="font-semibold">Add a deck</h2>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What kind of deck">
        <button type="button" role="radio" aria-checked={!building} className={`card p-3 text-left text-sm ${!building ? 'border-accent bg-accent/10' : ''}`} onClick={() => setBuilding(false)}>
          <div className="font-semibold">A deck I already have</div>
          <div className="mt-0.5 text-muted">A built paper deck. Its cards are added to your collection as being in this deck.</div>
        </button>
        <button type="button" role="radio" aria-checked={building} className={`card p-3 text-left text-sm ${building ? 'border-accent bg-accent/10' : ''}`} onClick={() => setBuilding(true)}>
          <div className="font-semibold">A deck I'm building</div>
          <div className="mt-0.5 text-muted">A plan: any cards, owned or not. Ones you own show where they are; the rest go on your wishlist.</div>
        </button>
      </div>
      <p className="text-sm text-muted">
        {building ? (
          <>Paste the list you're working towards, or leave it empty and add cards as you go.</>
        ) : (
          <>
            Paste its list (from Moxfield, Archidekt, MTGO, Arena or plain text). Search shows its cards as <span className="font-mono">Deck: {name || 'name'}</span>. To build a deck from cards in your bags, use a pull list and then <b>Keep as deck</b>.
          </>
        )}
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Deck name
          <input className="input" placeholder="e.g. Edgar vampires" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Format
          <select className="select" value={format} onChange={(e) => setFormat(e.target.value)}>
            {DECK_FORMATS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Decklist
        <textarea className="input min-h-[200px] py-2 font-mono text-sm" placeholder={'1 Edgar Markov\n1 Sol Ring\n1 Blood Crypt (RNA) 245 *F*'} value={decklist} onChange={(e) => setDecklist(e.target.value)} />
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
          {progress ? <Spinner /> : null} {building ? 'Start building' : 'Add deck'}
        </button>
      </div>
    </div>
  );
}

export default function MyDecksScreen() {
  const { pullLists, index, settings, wishes, coverage } = useCollection();
  const decks = useMemo(() => pullLists.filter((p) => p.kind === 'deck').sort((a, b) => Number(a.status === 'returned') - Number(b.status === 'returned') || a.name.localeCompare(b.name)), [pullLists]);
  const [showForm, setShowForm] = useState(false);

  const stats = useMemo(() => {
    const byDeck = new Map<string, { cards: number; value: number; week: number }>();
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    for (const d of decks) {
      const items = index.items.filter((i) => i.entry.locationType === 'out' && i.entry.locationId === d.id);
      const cards = items.reduce((s, i) => s + i.entry.quantity, 0);
      const value = items.reduce((s, i) => s + (unitPrice(i.card, i.entry.finish, settings) ?? 0) * i.entry.quantity, 0);
      const week = priceChanges(items, settings, weekAgo).reduce((s, c) => s + c.change * c.quantity, 0);
      byDeck.set(d.id, { cards, value, week });
    }
    return byDeck;
  }, [decks, index, settings]);

  return (
    <div>
      <PageHeader title="My decks">
        {!showForm && decks.length > 0 && (
          <button className="btn btn-sm btn-primary" onClick={() => setShowForm(true)}>
            <Icon name="plus" size={16} /> Add deck
          </button>
        )}
      </PageHeader>
      {(showForm || decks.length === 0) && <AddDeckForm onCancel={decks.length ? () => setShowForm(false) : undefined} />}
      <ul className="flex flex-col gap-2">
        {decks.map((d) => {
          const s = stats.get(d.id);
          const plan = wishes.filter((w) => w.locationId === d.id);
          const planned = plan.reduce((t, w) => t + w.quantity, 0);
          const toGet = plan.reduce((t, w) => t + (coverage.get(w.id)?.short ?? w.quantity), 0);
          return (
            <li key={d.id}>
              <Link to={`/my-decks/${d.id}`} className="card flex items-center gap-3 p-3 hover:bg-raised">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">
                  <Icon name="deck" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{d.name}</div>
                  <div className="truncate text-xs text-muted">
                    {[
                      d.format,
                      planned ? `Building: ${s?.cards ?? 0} of ${(s?.cards ?? 0) + planned} cards${toGet ? `, ${toGet} to get` : ''}` : d.status === 'returned' ? 'taken apart' : `${s?.cards ?? 0} cards`,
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
                <Icon name="next" className="text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

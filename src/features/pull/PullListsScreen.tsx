import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { createPullList } from '../../db/repo';
import { PageHeader } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { formatDate, plural } from '../../lib/format';
import { readFileText } from '../../lib/download';
import { PullIntoDialog } from './PullIntoDialog';

export default function PullListsScreen() {
  const { pullLists, entries } = useCollection();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [decklist, setDecklist] = useState('');
  const [exact, setExact] = useState(false);
  const [ignoreBasics, setIgnoreBasics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(!pullLists.some((p) => p.kind !== 'deck'));
  const [pullingInto, setPullingInto] = useState(false);
  const sorted = pullLists.filter((p) => p.kind !== 'deck').sort((a, b) => Number(a.status === 'returned') - Number(b.status === 'returned') || b.createdAt - a.createdAt);
  const outCount = (id: string) => entries.filter((e) => e.locationType === 'out' && e.locationId === id).reduce((s, e) => s + e.quantity, 0);

  const create = async () => {
    setBusy(true);
    try {
      const list = await createPullList({ name, decklist, exactPrinting: exact, ignoreBasics });
      navigate(`/pull/${list.id}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Pull lists">
        <button className="btn btn-sm" onClick={() => setPullingInto(true)} title="Paste a list: your copies go into a deck, cube or binder">
          <Icon name="pull" size={16} /> Pull into a deck or binder
        </button>
        {!showForm && (
          <button className="btn btn-sm btn-primary" onClick={() => setShowForm(true)}>
            <Icon name="plus" size={16} /> New
          </button>
        )}
      </PageHeader>
      {pullingInto && <PullIntoDialog onClose={() => setPullingInto(false)} />}
      {showForm && (
        <div className="card mb-4 flex flex-col gap-3 p-4">
          <h2 className="font-semibold">New pull list from a decklist</h2>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Deck name
            <input className="input" placeholder="e.g. Ragavan Commander" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Decklist
            <textarea
              className="input min-h-[200px] py-2 font-mono text-sm"
              placeholder={'Commander\n1 Ragavan, Nimble Pilferer\n\nDeck\n1 Sol Ring\n4 Lightning Bolt'}
              value={decklist}
              onChange={(e) => setDecklist(e.target.value)}
            />
          </label>
          <label className="btn btn-sm w-fit cursor-pointer">
            <Icon name="import" size={16} /> Load .txt file
            <input type="file" accept=".txt,.dek,.csv,text/plain" className="hidden" onChange={async (e) => e.target.files?.[0] && setDecklist(await readFileText(e.target.files[0]))} />
          </label>
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={exact} onChange={(e) => setExact(e.target.checked)} />
            Exact printing (only when the list names a set + number)
          </label>
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={ignoreBasics} onChange={(e) => setIgnoreBasics(e.target.checked)} />
            Ignore basic lands
          </label>
          <div className="flex gap-2">
            {pullLists.length > 0 && (
              <button className="btn" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            )}
            <button className="btn btn-primary" disabled={busy || !decklist.trim()} onClick={create}>
              Build pick list
            </button>
          </div>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {sorted.map((p) => {
          const pulled = p.picks.filter((x) => x.pulled).length;
          const out = outCount(p.id);
          return (
            <li key={p.id}>
              <Link to={`/pull/${p.id}`} className="card flex items-center gap-3 p-3 hover:bg-raised">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-xs text-muted">
                    {formatDate(p.createdAt)} · {pulled}/{p.picks.length} picks pulled · {p.missing.length} missing{out ? ` · ${plural(out, 'card')} out` : ''}
                  </div>
                </div>
                <span className={`rounded px-2 py-0.5 text-xs font-semibold uppercase ${p.status === 'active' ? (out ? 'bg-accent/20 text-accent' : 'bg-raised text-muted') : 'bg-ok/15 text-ok'}`}>
                  {p.status === 'returned' ? 'returned' : out ? 'out' : 'active'}
                </span>
                <Icon name="next" className="text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

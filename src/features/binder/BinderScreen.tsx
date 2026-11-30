import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { moveEntries } from '../../db/repo';
import { undoLast } from '../../db/write';
import { BINDER_ID, INBOX_ID } from '../../db/types';
import type { SearchItem } from '../../search/matcher';
import { binderBelowThreshold, binderCandidates } from '../../storage/binder';
import { formatMoney, usdPrice } from '../../lib/format';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { StorageTabs } from '../../components/StorageTabs';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/FillBar';
import { BinderPages } from './BinderPages';
import { useToast } from '../../components/Toast';

type Tab = 'pull' | 'binder' | 'pages';

function money(n: number | null): string {
  return n == null ? '—' : `$${n.toFixed(2)}`;
}

function CardRow({ item, checked, onToggle, note }: { item: SearchItem; checked: boolean; onToggle: () => void; note?: string }) {
  const price = usdPrice(item.card, item.entry.finish);
  return (
    <li className="flex items-center gap-3 border-b border-line/60 py-2 last:border-0">
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-[rgb(var(--accent))]"
        aria-label={`Select ${item.name}`}
        checked={checked}
        onChange={onToggle}
      />
      <Link to={item.card ? `/card/${item.card.id}` : '#'} className="w-10 shrink-0" aria-label={`Open ${item.name}`}>
        <CardImage card={item.card} name={item.name} />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{item.name}</span>
          <FoilMark finish={item.entry.finish} />
        </div>
        <div className="truncate text-xs text-muted">
          {item.card?.set.toUpperCase()} #{item.card?.collector_number}
          {item.entry.condition !== 'NM' && ` · ${item.entry.condition}`}
          {note && <span className="text-warn"> · {note}</span>}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="font-semibold tabular-nums">{money(price)}</div>
        <div className="text-xs text-muted tabular-nums">×{item.entry.quantity}</div>
      </div>
    </li>
  );
}

export default function BinderScreen() {
  const { index, settings } = useCollection();
  const toast = useToast();
  const threshold = settings.binderThreshold;
  const [tab, setTab] = useSessionState<Tab>('binder.tab', 'pull');
  const [params] = useSearchParams();
  const wanted = params.get('tab');
  useEffect(() => {
    if (wanted === 'pull' || wanted === 'binder' || wanted === 'pages') setTab(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const candidates = useMemo(() => binderCandidates(index.items, threshold), [index, threshold]);
  const inBinder = useMemo(
    () => index.items.filter((i) => i.entry.locationType === 'binder').sort((a, b) => a.name.localeCompare(b.name)),
    [index],
  );
  const below = useMemo(() => new Set(binderBelowThreshold(inBinder, threshold).map((i) => i.entry.id)), [inBinder, threshold]);

  // Candidates grouped by bag, in walking order.
  const groups = useMemo(() => {
    const out: { label: string; isBag: boolean; items: SearchItem[] }[] = [];
    for (const item of candidates) {
      const last = out[out.length - 1];
      if (last && last.label === item.locationLabel) last.items.push(item);
      else out.push({ label: item.locationLabel, isBag: item.entry.locationType === 'bag', items: [item] });
    }
    return out;
  }, [candidates]);

  const count = (items: SearchItem[]) => items.reduce((s, i) => s + i.entry.quantity, 0);
  const value = (items: SearchItem[]) => items.reduce((s, i) => s + (usdPrice(i.card, i.entry.finish) ?? 0) * i.entry.quantity, 0);
  const visible = tab === 'pull' ? candidates : inBinder;
  const chosen = visible.filter((i) => selected.has(i.entry.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setAll = (items: SearchItem[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const i of items) {
        if (on) n.add(i.entry.id);
        else n.delete(i.entry.id);
      }
      return n;
    });

  const move = async (items: SearchItem[], dest: 'binder' | 'inbox') => {
    if (!items.length) return;
    setBusy(true);
    try {
      const n = count(items);
      await moveEntries(
        items.map((i) => ({ entryId: i.entry.id })),
        dest,
        dest === 'binder' ? BINDER_ID : INBOX_ID,
        dest === 'binder' ? `Move ${n} card${n === 1 ? '' : 's'} to the Binder` : `Move ${n} card${n === 1 ? '' : 's'} from the Binder to the Inbox`,
      );
      setSelected(new Set());
      toast.show({
        message: dest === 'binder' ? `${n} card${n === 1 ? '' : 's'} moved to the Binder` : `${n} card${n === 1 ? '' : 's'} moved to the Inbox`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Binder">
        <Link className="btn btn-sm" to="/settings#binder">
          <Icon name="settings" size={16} /> Over {threshold > 0 ? `$${threshold.toFixed(2)}` : '(off)'}
        </Link>
      </PageHeader>
      <StorageTabs />

      <div className="card mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm">
        <span>
          <span className="font-semibold">{count(inBinder)}</span> in the Binder · {formatMoney(value(inBinder), 'USD')}
        </span>
        <span className={candidates.length ? 'font-semibold text-accent' : 'text-muted'}>
          {count(candidates)} over ${threshold.toFixed(2)} still in bags
        </span>
        <span className="w-full text-xs text-muted">TCGplayer market prices via Scryfall, for each card's finish.</span>
      </div>

      {threshold <= 0 && (
        <p className="card mb-3 p-3 text-sm text-warn">
          Binder flagging is off. Set an amount in{' '}
          <Link className="underline" to="/settings#binder">
            Settings
          </Link>
          .
        </p>
      )}

      <div className="mb-3 flex gap-2" role="tablist">
        {(
          [
            ['pull', `To pull (${count(candidates)})`],
            ['binder', `In the Binder (${count(inBinder)})`],
            ['pages', 'Pages'],
          ] as const
        ).map(([t, label]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`btn btn-sm flex-1 ${tab === t ? 'btn-primary' : ''}`}
            onClick={() => {
              setTab(t);
              setSelected(new Set());
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'pull' &&
        (groups.length === 0 ? (
          <EmptyState icon="check" title="Nothing to pull">
            No cards over ${threshold.toFixed(2)} are in your bags or the Inbox.
          </EmptyState>
        ) : (
          <div className="flex flex-col gap-3 pb-24">
            <p className="text-sm text-muted">Grouped by bag in walking order. Take these out, put them in the binder, then tap Move.</p>
            {groups.map((g) => {
              const allOn = g.items.every((i) => selected.has(i.entry.id));
              return (
                <section key={g.label} className="card px-3 py-2">
                  <div className="flex items-center gap-2 border-b border-line py-1">
                    {g.isBag ? <BagLabel label={g.label} to={`/bag/${encodeURIComponent(g.label)}`} size="sm" /> : <LocationChip label={g.label} to="/bag/inbox" />}
                    <span className="flex-1 text-xs text-muted">
                      {count(g.items)} card{count(g.items) === 1 ? '' : 's'}
                    </span>
                    <button className="btn btn-ghost btn-sm" onClick={() => setAll(g.items, !allOn)}>
                      {allOn ? 'Clear' : 'Select all'}
                    </button>
                  </div>
                  <ul>
                    {g.items.map((i) => (
                      <CardRow key={i.entry.id} item={i} checked={selected.has(i.entry.id)} onToggle={() => toggle(i.entry.id)} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ))}

      {tab === 'binder' &&
        (inBinder.length === 0 ? (
          <EmptyState icon="cards" title="The Binder is empty" action={<Link className="btn" to="/import">Import cards</Link>}>
            Imports send cards over ${threshold.toFixed(2)} here, or move them from the “To pull” tab.
          </EmptyState>
        ) : (
          <div className="pb-24">
            {below.size > 0 && (
              <div className="card mb-3 flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="flex-1">
                  {below.size} stack{below.size === 1 ? ' is' : 's are'} now worth ${threshold.toFixed(2)} or less.
                </span>
                <button className="btn btn-sm" onClick={() => setAll(inBinder.filter((i) => below.has(i.entry.id)), true)}>
                  Select them
                </button>
              </div>
            )}
            <ul className="card px-3">
              {inBinder.map((i) => (
                <CardRow
                  key={i.entry.id}
                  item={i}
                  checked={selected.has(i.entry.id)}
                  onToggle={() => toggle(i.entry.id)}
                  note={below.has(i.entry.id) ? `under $${threshold.toFixed(2)}` : undefined}
                />
              ))}
            </ul>
          </div>
        ))}

      {tab === 'pages' && <BinderPages items={inBinder} />}

      {tab !== 'pages' && visible.length > 0 && (
        <div className="sticky bottom-[64px] z-10 -mx-4 flex gap-2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur min-[900px]:bottom-0">
          <button className="btn" onClick={() => setAll(visible, chosen.length !== visible.length)}>
            {chosen.length === visible.length ? 'Clear' : 'Select all'}
          </button>
          {tab === 'pull' ? (
            <button className="btn btn-primary flex-1" disabled={busy || !chosen.length} onClick={() => void move(chosen, 'binder')}>
              {busy ? <Spinner /> : <Icon name="move" size={18} />} Move {count(chosen)} to Binder
            </button>
          ) : (
            <button className="btn btn-primary flex-1" disabled={busy || !chosen.length} onClick={() => void move(chosen, 'inbox')}>
              {busy ? <Spinner /> : <Icon name="move" size={18} />} Move {count(chosen)} back to Inbox
            </button>
          )}
        </div>
      )}
    </div>
  );
}

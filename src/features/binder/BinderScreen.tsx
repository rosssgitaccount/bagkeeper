import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { moveEntries } from '../../db/repo';
import { undoLast } from '../../db/write';
import { BINDER_ID, INBOX_ID, type BinderDef } from '../../db/types';
import type { SearchItem } from '../../search/matcher';
import { binderAdvice, describeHold } from '../../prices/hold';
import { usePriceTrends } from '../../prices/trends';
import { formatMoney, usdPrice, plural } from '../../lib/format';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/FillBar';
import { BinderDialog } from './BinderDialog';
import { bindersOf, newBinder } from '../../storage/binders';
import { useToast } from '../../components/Toast';

type Tab = 'binders' | 'pull' | 'binder';

function money(n: number | null): string {
  return n == null ? '—' : `$${n.toFixed(2)}`;
}

function CardRow({ item, checked, onToggle, note, hold, holdTone }: { item: SearchItem; checked: boolean; onToggle: () => void; note?: string; hold?: string; holdTone?: 'ok' | 'wait' }) {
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
        <CardImage card={item.card} name={item.name} lang={item.entry.language} />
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
        {hold && <div className={`truncate text-xs ${holdTone === 'wait' ? 'text-warn' : 'text-ok'}`}>{hold}</div>}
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
  const navigate = useNavigate();
  const threshold = settings.binderThreshold;
  const binders = useMemo(() => bindersOf(settings), [settings]);
  const [savedTab, setTab] = useSessionState<Tab>('binder.tab', 'binders');
  const tab: Tab = (['binders', 'pull', 'binder'] as const).includes(savedTab) ? savedTab : 'binders';
  const [target, setTarget] = useSessionState('binder.target', BINDER_ID);
  const [creating, setCreating] = useState<BinderDef | null>(null);
  const [params] = useSearchParams();
  const wanted = params.get('tab');
  useEffect(() => {
    if (wanted === 'pull' || wanted === 'binder' || wanted === 'binders') setTab(wanted);
    if (wanted === 'pages') navigate(`/binder/${BINDER_ID}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  const targetBinder = binders.find((b) => b.id === target) ?? binders[0];
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const trends = usePriceTrends();
  const holdDays = settings.binderHoldDays;
  const advice = useMemo(() => binderAdvice(index.items, threshold, holdDays, trends.data), [index, threshold, holdDays, trends.data]);
  const candidates = advice.toBinder;
  const waiting = advice.toBinderWaiting;
  const holdText = (i: SearchItem, isWaiting: boolean) => {
    const h = advice.holds.get(i.entry.id) ?? null;
    const text = describeHold(h, threshold);
    if (!text) return undefined;
    if (!isWaiting) return text;
    const left = Math.max(1, holdDays - (h?.days ?? 0));
    return `${text}: could be a spike, wait ${left} more day${left === 1 ? '' : 's'}`;
  };
  const inBinder = useMemo(
    () => index.items.filter((i) => i.entry.locationType === 'binder').sort((a, b) => a.name.localeCompare(b.name)),
    [index],
  );
  const below = useMemo(() => new Set(advice.outOfBinder.map((i) => i.entry.id)), [advice]);
  const belowWaiting = useMemo(() => new Set(advice.outOfBinderWaiting.map((i) => i.entry.id)), [advice]);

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
  const visible = tab === 'pull' ? [...candidates, ...waiting] : inBinder;
  // "Select all" in the bar picks the cards that are ready (not the ones still waiting to see if the price holds).
  const selectable = tab === 'pull' ? candidates : inBinder;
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
        dest === 'binder' ? targetBinder.id : INBOX_ID,
        dest === 'binder' ? `Move ${n} card${n === 1 ? '' : 's'} to ${targetBinder.name}` : `Move ${n} card${n === 1 ? '' : 's'} from a binder to the Inbox`,
      );
      setSelected(new Set());
      toast.show({
        message: dest === 'binder' ? `✓ ${n} card${n === 1 ? '' : 's'} moved to ${targetBinder.name}` : `✓ ${n} card${n === 1 ? '' : 's'} moved to the Inbox`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Binders">
        <button className="btn btn-sm btn-primary" onClick={() => setCreating(newBinder())}>
          <Icon name="plus" size={16} /> New binder
        </button>
        <Link className="btn btn-sm" to="/settings#binder">
          <Icon name="settings" size={16} /> Over {threshold > 0 ? `$${threshold.toFixed(2)}` : '(off)'}
        </Link>
      </PageHeader>

      <div className="card mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm">
        <span>
          <span className="font-semibold">{count(inBinder)}</span> in {binders.length === 1 ? 'the binder' : `${binders.length} binders`} · {formatMoney(value(inBinder), 'USD')}
        </span>
        <span className={candidates.length ? 'font-semibold text-accent' : 'text-muted'}>
          {count(candidates)} over ${threshold.toFixed(2)} still in bags
        </span>
        {waiting.length > 0 && <span className="text-warn">{count(waiting)} more waiting to see if the price holds</span>}
        <span className="w-full text-xs text-muted">
          TCGplayer market prices via Scryfall, for each card's finish.
          {holdDays > 0 ? ` A card is suggested once its price has stayed over (or under) the amount for ${holdDays} day${holdDays === 1 ? '' : 's'}.` : ''}
        </span>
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
            ['binders', `Binders (${binders.length})`],
            ['pull', `To pull (${count(candidates)})`],
            ['binder', `Cards (${count(inBinder)})`],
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

      {tab === 'binders' && (
        <ul className="flex flex-col gap-2 pb-6">
          {binders.map((b) => {
            const mine = inBinder.filter((i) => i.entry.locationId === b.id);
            const pockets = b.stackCopies ? mine.length : count(mine);
            const total = b.sheets * 2 * b.cols * b.rows;
            return (
              <li key={b.id}>
                <Link to={`/binder/${b.id}`} className="card flex items-center gap-3 p-3 hover:bg-raised">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-raised">
                    <span className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${Math.min(b.cols, 5)}, 6px)` }} aria-hidden>
                      {Array.from({ length: Math.min(b.cols, 5) * Math.min(b.rows, 5) }, (_, k) => (
                        <span key={k} className="h-2 w-1.5 rounded-[1px] bg-muted/60" />
                      ))}
                    </span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">
                      {b.name}
                      {b.id === BINDER_ID && <span className="ml-2 text-xs font-normal text-muted">main · valuable cards go here</span>}
                    </div>
                    <div className="truncate text-xs text-muted">
                      {b.cols} × {b.rows} · {b.type === 'fixed' ? 'fixed pages' : b.type === 'ring' ? 'ring binder' : 'kind not set'}
                      {b.sheets > 0 && ` · ${plural(b.sheets, 'sheet')}`} · {plural(count(mine), 'card')} · {formatMoney(value(mine), 'USD')}
                    </div>
                    {total > 0 && (
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
                        <div className={`h-full rounded-full ${pockets > total ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${Math.min(100, (pockets / total) * 100)}%` }} />
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 text-right text-xs text-muted tabular-nums">{total > 0 ? `${Math.max(0, total - pockets)} free` : ''}</span>
                  <Icon name="next" className="shrink-0 text-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {creating && <BinderDialog binder={creating} isNew onClose={() => setCreating(null)} />}

      {tab === 'pull' &&
        (groups.length === 0 && waiting.length === 0 ? (
          <EmptyState icon="check" title="Nothing to pull">
            No cards over ${threshold.toFixed(2)} are in your bags or the Inbox.
          </EmptyState>
        ) : (
          <div className="flex flex-col gap-3 pb-24" data-swipe="binder-pull" data-swipe-title="To the binder">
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
                      <CardRow key={i.entry.id} item={i} checked={selected.has(i.entry.id)} onToggle={() => toggle(i.entry.id)} hold={holdText(i, false)} holdTone="ok" />
                    ))}
                  </ul>
                </section>
              );
            })}
            {groups.length === 0 && <p className="card p-3 text-sm text-muted">No card has stayed over ${threshold.toFixed(2)} for {holdDays} days yet.</p>}
            {waiting.length > 0 && (
              <section className="card px-3 py-2">
                <div className="flex items-center gap-2 border-b border-line py-1">
                  <span className="flex-1 text-sm font-semibold">Waiting: over ${threshold.toFixed(2)} for less than {holdDays} day{holdDays === 1 ? '' : 's'}</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => setAll(waiting, !waiting.every((i) => selected.has(i.entry.id)))}>
                    {waiting.every((i) => selected.has(i.entry.id)) ? 'Clear' : 'Select all'}
                  </button>
                </div>
                <p className="pt-2 text-xs text-muted">These only just went up, so it may be a short spike. They move to the list above once the price holds; you can still move them now.</p>
                <ul>
                  {waiting.map((i) => (
                    <CardRow key={i.entry.id} item={i} checked={selected.has(i.entry.id)} onToggle={() => toggle(i.entry.id)} note={i.locationLabel} hold={holdText(i, true)} holdTone="wait" />
                  ))}
                </ul>
              </section>
            )}
          </div>
        ))}

      {tab === 'binder' &&
        (inBinder.length === 0 ? (
          <EmptyState icon="cards" title="The Binder is empty" action={<Link className="btn" to="/import">Import cards</Link>}>
            Imports send cards over ${threshold.toFixed(2)} here, or move them from the “To pull” tab.
          </EmptyState>
        ) : (
          <div className="pb-24">
            {(below.size > 0 || belowWaiting.size > 0) && (
              <div className="card mb-3 flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="flex-1">
                  {below.size > 0
                    ? `${below.size} stack${below.size === 1 ? ' has' : 's have'} been worth $${threshold.toFixed(2)} or less for ${holdDays}+ days.`
                    : 'Nothing has stayed under the binder amount long enough to take out.'}
                  {belowWaiting.size > 0 && <span className="block text-xs text-warn">{belowWaiting.size} more only just dropped; wait and see if it lasts.</span>}
                </span>
                {below.size > 0 && (
                  <button className="btn btn-sm" onClick={() => setAll(inBinder.filter((i) => below.has(i.entry.id)), true)}>
                    Select them
                  </button>
                )}
              </div>
            )}
            <ul className="card px-3" data-swipe="binder" data-swipe-title="Binder">
              {inBinder.map((i) => (
                <CardRow
                  key={i.entry.id}
                  item={i}
                  checked={selected.has(i.entry.id)}
                  onToggle={() => toggle(i.entry.id)}
                  note={binders.length > 1 ? binders.find((b) => b.id === i.entry.locationId)?.name ?? 'Binder' : undefined}
                  hold={below.has(i.entry.id) ? `${describeHold(advice.holds.get(i.entry.id) ?? null, threshold) || `under $${threshold.toFixed(2)}`}: can come out` : belowWaiting.has(i.entry.id) ? holdText(i, true) : undefined}
                  holdTone={below.has(i.entry.id) ? 'ok' : 'wait'}
                />
              ))}
            </ul>
          </div>
        ))}

      {tab !== 'binders' && visible.length > 0 && (
        <div className="sticky bottom-[64px] z-10 -mx-4 flex flex-wrap gap-2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur min-[900px]:bottom-0">
          <button className="btn" onClick={() => (chosen.length ? setSelected(new Set()) : setAll(selectable, true))}>
            {chosen.length ? 'Clear' : 'Select all'}
          </button>
          {tab === 'pull' && binders.length > 1 && (
            <select className="select" aria-label="Binder to move them to" value={targetBinder.id} onChange={(e) => setTarget(e.target.value)}>
              {binders.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          {tab === 'pull' ? (
            <button className="btn btn-primary flex-1" disabled={busy || !chosen.length} onClick={() => void move(chosen, 'binder')}>
              {busy ? <Spinner /> : <Icon name="move" size={18} />} Move {count(chosen)} to {targetBinder.name}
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

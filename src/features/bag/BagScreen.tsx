import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { DEFAULT_LABEL_FORMAT, INBOX_ID, type Bag, type BagStatus } from '../../db/types';
import { formatLabel, normalizeLabel } from '../../lib/labels';
import { compareSlots } from '../../storage/model';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { BagLabel } from '../../components/BagLabel';
import { FillBar } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark } from '../../components/LanguagePicker';
import { formatDate, formatMoney, unitPrice, plural } from '../../lib/format';
import { EntryEditDialog } from './EntryEditDialog';
import { BagCheck } from './BagCheck';
import { BagQuickAdd } from './BagQuickAdd';
import { valueFlag } from '../../storage/binder';
import { bagOrder, deleteBag, deleteEntries, isEntryChecked, mergeBags, moveBag, removeOneCopy, reverseBagOrder, setBagStatus, setStackOrder, updateBag } from '../../db/repo';
import { useDragOrder } from './useDragOrder';
import { MoveDialog } from '../search/MoveDialog';
import { OverflowDialog } from './OverflowDialog';
import { BagInboxDialog } from './BagInboxDialog';
import { Dialog } from '../../components/Dialog';
import { BagPicker, type PickedLocation } from '../../components/BagPicker';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { fillStatus } from '../../storage/health';
import { BoxRowSelect } from '../import/TargetPicker';
import type { SearchItem } from '../../search/matcher';
import { CardSizeControl, cardColumns, useCardSize } from '../../components/CardSize';
import { useLongPress } from '../../components/useLongPress';
import { PreconPrintingsDialog } from '../complete/PreconPrintingsDialog';
import { SellDialog } from '../sell/SellDialog';

function EditBagDialog({ bag, onClose }: { bag: Bag; onClose: () => void }) {
  const { settings } = useCollection();
  const [nickname, setNickname] = useState(bag.nickname ?? '');
  const [capacity, setCapacity] = useState<string>(bag.capacity ? String(bag.capacity) : '');
  const [notes, setNotes] = useState(bag.notes ?? '');
  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit bag"
      footer={
        <button
          className="btn btn-primary"
          onClick={async () => {
            const cap = Number(capacity);
            await updateBag(bag.id, { nickname: nickname.trim() || undefined, capacity: cap > 0 ? cap : undefined, notes: notes.trim() || undefined });
            onClose();
          }}
        >
          Save
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Nickname
          <input className="input" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="e.g. Red commons" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Capacity (blank = default {settings.defaultCapacity})
          <input className="input" type="number" min={1} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Notes
          <textarea className="input min-h-[80px] py-2" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}

function MoveBagDialog({ bag, onClose }: { bag: Bag; onClose: () => void }) {
  const [boxId, setBoxId] = useState(bag.boxId);
  const [row, setRow] = useState(bag.row);
  const [position, setPosition] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const navigate = useNavigate();
  return (
    <Dialog
      open
      onClose={onClose}
      title="Move bag to another box/row"
      footer={
        <button
          className="btn btn-primary"
          onClick={async () => {
            try {
              const res = await moveBag(bag.id, { boxId, row, position: Number(position) > 0 ? Number(position) : undefined });
              toast.show({ message: `Relabel the physical bag: ${res.oldLabel} → ${res.newLabel}`, tone: 'warn', duration: 0, action: { label: 'Print label', onClick: () => navigate(`/labels?bags=${bag.id}`) } });
              onClose();
              navigate(`/bag/${encodeURIComponent(res.newLabel)}`, { replace: true });
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Move bag
        </button>
      }
    >
      <div className="flex flex-wrap items-end gap-2">
        <BoxRowSelect boxId={boxId} row={row} onChange={(b, r) => (setBoxId(b), setRow(r))} />
        <label className="flex flex-col text-xs">
          Position (blank = next free)
          <input className="input w-28" type="number" min={1} value={position} onChange={(e) => setPosition(e.target.value)} />
        </label>
      </div>
      <p className="mt-3 text-sm text-warn">The bag's ID changes. You'll need to relabel the physical bag.</p>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </Dialog>
  );
}

type BagSort = 'order' | 'reverse' | 'name';

/** Re-mounts the bag page per bag, so selections and dialogs don't carry over to the next bag. */
export default function BagRoute() {
  const { ref = '' } = useParams();
  return <BagScreen key={ref} />;
}

function BagScreen() {
  const { ref = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { bags, boxes, index, labelOf, slots, slotById, thresholds, settings } = useCollection();
  const [view, setView] = useSessionState<'list' | 'grid'>('bag.view', 'list');
  const [savedSort, setSort] = useSessionState<BagSort>('bag.sort', 'order');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<null | 'edit' | 'move' | 'merge' | 'delete' | 'moveCards' | 'overflow' | 'bagInbox' | 'printings' | 'sell'>(null);
  const [mergeDest, setMergeDest] = useState<PickedLocation | null>(null);
  const [editing, setEditing] = useState<SearchItem | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkMode, setCheckMode] = useState<{ kind: 'all' | 'unchecked' | 'range'; ids?: string[] }>({ kind: 'all' });
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isInbox = ref.toLowerCase() === 'inbox';
  // The Inbox always lists cards in the order they went in (card 1 first), never A–Z.
  const sort: BagSort = isInbox ? 'order' : savedSort;
  const bag = useMemo(() => {
    if (isInbox) return undefined;
    const want = normalizeLabel(decodeURIComponent(ref));
    const boxNum = new Map(boxes.map((b) => [b.id, b.number]));
    return (
      bags.find((b) => b.id === ref) ??
      bags.find((b) => normalizeLabel(labelOf(b.id)) === want) ??
      bags.find((b) => normalizeLabel(formatLabel(DEFAULT_LABEL_FORMAT, boxNum.get(b.boxId) ?? 0, b.row, b.position)) === want)
    );
  }, [bags, boxes, ref, labelOf, isInbox]);

  // Neighbouring bags in storage order (box, row, position) for the previous/next buttons.
  const [prevBag, nextBag] = useMemo(() => {
    if (!bag) return [undefined, undefined];
    const sorted = [...slots].sort(compareSlots);
    const i = sorted.findIndex((x) => x.id === bag.id);
    return i < 0 ? [undefined, undefined] : [sorted[i - 1], sorted[i + 1]];
  }, [slots, bag]);

  const items: SearchItem[] = useMemo(() => {
    const list = isInbox
      ? index.items.filter((i) => i.entry.locationType === 'inbox' && i.entry.locationId === INBOX_ID)
      : bag
        ? index.items.filter((i) => i.entry.locationType === 'bag' && i.entry.locationId === bag.id)
        : [];
    const sorted = [...list];
    if (sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
    else {
      sorted.sort((a, b) => bagOrder(a.entry, b.entry) || a.name.localeCompare(b.name));
      if (sort === 'reverse') sorted.reverse();
    }
    return sorted;
  }, [index, bag, isInbox, sort]);
  // Drag to reorder (list view, bag order): the list shows the live order while a card is dragged.
  const canReorder = view === 'list' && sort !== 'name' && items.length > 1;
  const itemIds = useMemo(() => items.map((i) => i.entry.id), [items]);
  const drag = useDragOrder(itemIds, async (shownOrder) => {
    const frontToBack = sort === 'reverse' ? [...shownOrder].reverse() : shownOrder;
    await setStackOrder(isInbox ? 'inbox' : 'bag', isInbox ? INBOX_ID : (bag?.id ?? ''), frontToBack);
    toast.show({ message: 'Order saved', tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
  });
  const shownItems = useMemo(() => {
    if (!canReorder) return items;
    const byId = new Map(items.map((i) => [i.entry.id, i]));
    const out = drag.order.map((id) => byId.get(id)).filter((i): i is SearchItem => Boolean(i));
    return out.length === items.length ? out : items;
  }, [canReorder, items, drag.order]);
  // Card positions in the bag (card 1 = first card in), shown in bag order.
  const positions = useMemo(() => {
    const out = new Map<string, string>();
    if (sort === 'name') return out;
    const front = sort === 'order' ? shownItems : [...shownItems].reverse();
    let n = 0;
    for (const i of front) {
      const from = n + 1;
      n += i.entry.quantity;
      out.set(i.entry.id, from === n ? `#${from}` : `#${from}–${n}`);
    }
    return out;
  }, [shownItems, sort]);
  const front = useMemo(() => (bag ? items.reduce<SearchItem | undefined>((f, i) => (!f || bagOrder(i.entry, f.entry) < 0 ? i : f), undefined) : undefined), [items, bag]);
  // Bag order with each stack's positions and whether it has been checked card by card.
  const checkInfo = useMemo(() => {
    const ordered = [...items].sort((a, b) => bagOrder(a.entry, b.entry) || a.name.localeCompare(b.name));
    const spans: { id: string; from: number; to: number; checked: boolean }[] = [];
    let n = 0;
    for (const i of ordered) {
      const from = n + 1;
      n += i.entry.quantity;
      spans.push({ id: i.entry.id, from, to: n, checked: isEntryChecked(i.entry, bag?.lastCheckedAt) });
    }
    const unchecked = spans.filter((s) => !s.checked);
    const ranges: [number, number][] = [];
    for (const s of unchecked) {
      const last = ranges[ranges.length - 1];
      if (last && last[1] + 1 === s.from) last[1] = s.to;
      else ranges.push([s.from, s.to]);
    }
    return {
      ordered,
      spans,
      total: n,
      unchecked,
      uncheckedCount: unchecked.reduce((t, s) => t + s.to - s.from + 1, 0),
      ranges: ranges.map(([a, b]) => (a === b ? `#${a}` : `#${a}–${b}`)).join(', '),
      anyChecked: spans.some((s) => s.checked),
    };
  }, [items, bag?.lastCheckedAt]);
  const startCheck = (kind: 'all' | 'unchecked' | 'range', ids?: string[]) => {
    setCheckMode({ kind, ids });
    setChecking(true);
  };
  const reservedItems = useMemo(() => (bag ? index.items.filter((i) => i.entry.locationType === 'out' && i.entry.originLocationId === bag.id) : []), [index, bag]);
  const { px } = useCardSize();
  // In the grid, a phone's tap opens the card to swipe through (nothing selected yet); press and hold selects.
  const longPress = useLongPress((id) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }));

  if (!isInbox && !bag) {
    return (
      <div>
        <PageHeader title="Bag not found" back={() => navigate(-1)} />
        <EmptyState icon="box" title={`No bag “${decodeURIComponent(ref)}”`} action={<Link className="btn" to="/storage">Storage map</Link>}>
          It may have been moved, renumbered or deleted.
        </EmptyState>
      </div>
    );
  }

  const slot = bag ? slotById.get(bag.id) : undefined;
  const label = bag ? labelOf(bag.id) : 'Inbox';
  const count = items.reduce((s, i) => s + i.entry.quantity, 0);
  const value = items.reduce((s, i) => s + (unitPrice(i.card, i.entry.finish, settings) ?? 0) * i.entry.quantity, 0);
  const st = slot ? fillStatus(slot, thresholds) : null;
  const box = bag ? boxes.find((b) => b.id === bag.boxId) : undefined;
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allSelected = items.length > 0 && items.every((i) => selected.has(i.entry.id));
  const setStatus = async (s: BagStatus) => {
    if (!bag) return;
    await setBagStatus(bag.id, s);
    toast.show({ message: `Marked ${label} ${s}`, tone: 'success' });
  };

  return (
    <div>
      <PageHeader title={isInbox ? 'Inbox (unbagged)' : <BagLabel label={label} size="lg" />} back={() => navigate(-1)}>
        {bag && (
          <div className="flex items-center gap-1" aria-label="Other bags">
            {[
              { slot: prevBag, icon: 'back' as const, word: 'Previous' },
              { slot: nextBag, icon: 'next' as const, word: 'Next' },
            ].map(({ slot: sl, icon, word }) =>
              sl ? (
                <Link
                  key={word}
                  className="btn btn-sm min-w-[44px] gap-1 px-2"
                  to={`/bag/${encodeURIComponent(labelOf(sl.id))}`}
                  replace
                  aria-label={`${word} bag: ${labelOf(sl.id)}`}
                  title={`${word} bag: ${labelOf(sl.id)}`}
                >
                  {icon === 'back' && <Icon name="back" size={16} />}
                  <span className="hidden font-mono text-xs min-[480px]:inline">{labelOf(sl.id)}</span>
                  {icon === 'next' && <Icon name="next" size={16} />}
                </Link>
              ) : (
                <span key={word} className="btn btn-sm pointer-events-none px-2 opacity-40" aria-hidden="true">
                  <Icon name={icon} size={16} />
                </span>
              ),
            )}
          </div>
        )}
        {bag && (
          <Link className="btn btn-sm" to={`/labels?bags=${bag.id}`}>
            <Icon name="print" size={16} /> Label
          </Link>
        )}
      </PageHeader>

      {items.some((i) => i.entry.pendingMove) && (
        <Link to="/tasks" className="card mb-3 flex items-center gap-2 border-warn/50 bg-warn/10 p-3 text-sm hover:bg-warn/15">
          <Icon name="move" size={18} className="text-warn" />
          <span className="flex-1">
            {items.filter((i) => i.entry.pendingMove).map((i) => i.name).slice(0, 3).join(', ')}
            {items.filter((i) => i.entry.pendingMove).length > 3 ? '…' : ''} {items.filter((i) => i.entry.pendingMove).length === 1 ? 'is' : 'are'} waiting to be moved out of here.
          </span>
          <span className="font-semibold text-accent">Tasks</span>
        </Link>
      )}

      <div className="card mb-3 p-3">
        {bag && slot && (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              {bag.nickname && <span className="font-semibold">{bag.nickname}</span>}
              <span className="text-muted">
                {box?.name} · row {bag.row} · position {bag.position}
              </span>
              <span className={`rounded px-1.5 py-0.5 text-xs font-semibold uppercase ${bag.status === 'open' ? 'bg-ok/15 text-ok' : 'bg-raised text-muted'}`}>{bag.status}</span>
              {st === 'low' && <span className="rounded bg-warn/20 px-1.5 py-0.5 text-xs font-bold uppercase text-warn">Low</span>}
              {st === 'empty' && <span className="rounded bg-raised px-1.5 py-0.5 text-xs font-bold uppercase text-muted">Empty{bag.reusable ? ' · reusable' : ''}</span>}
            </div>
            <FillBar bag={slot} thresholds={thresholds} className="mb-1" />
            <div className="mb-2 flex justify-between text-xs text-muted">
              <span>
                {slot.physical} in bag{slot.reserved ? ` + ${slot.reserved} out with decks` : ''} / {slot.capacity}
              </span>
              <span>created {formatDate(bag.createdAt)}</span>
            </div>
            {bag.notes && <p className="mb-2 text-sm text-muted">{bag.notes}</p>}
            {front && (
              <Link to={front.card ? `/card/${front.card.id}` : '#'} className="mb-2 flex items-center gap-3 rounded-lg bg-bg/40 p-2 hover:bg-raised">
                <CardImage card={front.card} name={front.name} className="w-14 shrink-0" lang={front.entry.language} />
                <span className="min-w-0">
                  <span className="block text-xs uppercase tracking-wider text-muted">Front card</span>
                  <span className="block truncate font-semibold">{front.name}</span>
                </span>
              </Link>
            )}
          </>
        )}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">{plural(count, 'card')}</span>
          <span className="text-muted">{plural(items.length, 'stack')}</span>
          <span className="text-muted">{formatMoney(value, settings.currency)}</span>
        </div>
        {isInbox && items.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" onClick={() => setDialog('bagInbox')}>
              <Icon name="box" size={18} /> {selected.size ? `Bag ${items.filter((i) => selected.has(i.entry.id)).reduce((s, i) => s + i.entry.quantity, 0)} selected cards…` : 'Bag these cards…'}
            </button>
            <span className="text-xs text-muted">Auto-fill your bags like an import, opening new bags when needed.</span>
          </div>
        )}
        {bag && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn btn-sm" onClick={() => setDialog('edit')}>
              Edit
            </button>
            {bag.status !== 'full' && (
              <button className="btn btn-sm" onClick={() => setStatus('full')} title="Imports and moves skip it; it stays full until you mark it open">
                Mark full
              </button>
            )}
            <button className="btn btn-sm" disabled={count < 2} onClick={() => setDialog('overflow')} title="Keep the first cards and move the rest out of the back">
              <Icon name="move" size={16} /> Too full…
            </button>
            {bag.status !== 'open' && (
              <button className="btn btn-sm" onClick={() => setStatus('open')}>
                Mark open
              </button>
            )}
            {bag.status !== 'reserved' && (
              <button className="btn btn-sm" onClick={() => setStatus('reserved')} title="Reserved bags are skipped by imports">
                Reserve
              </button>
            )}
            <button
              className="btn btn-sm"
              disabled={items.length < 2}
              title="Flip front and back, if card 1 is really at the back of the bag"
              onClick={async () => {
                const frontToBack = [...items].sort((a, b) => bagOrder(a.entry, b.entry) || a.name.localeCompare(b.name)).map((i) => i.entry.id);
                await reverseBagOrder(bag.id, frontToBack);
                toast.show({ message: `Reversed the order of ${label}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              }}
            >
              <Icon name="sort" size={16} /> Reverse order
            </button>
            <button className="btn btn-sm" onClick={() => setDialog('merge')} disabled={!items.length}>
              <Icon name="merge" size={16} /> Merge into…
            </button>
            <button className="btn btn-sm" onClick={() => setDialog('move')}>
              <Icon name="move" size={16} /> Move bag
            </button>
            <button className="btn btn-sm" disabled={!items.length} onClick={() => setDialog('printings')} title="Put the cards back on a preconstructed deck's printings (set, number, foil)">
              <Icon name="flip" size={16} /> Use a precon's printings
            </button>
            {st === 'low' && (
              <Link className="btn btn-sm" to={`/consolidate?bag=${bag.id}`}>
                Consolidate
              </Link>
            )}
            <button className="btn btn-sm btn-danger" onClick={() => setDialog('delete')}>
              <Icon name="trash" size={16} /> Delete
            </button>
          </div>
        )}
      </div>

      {bag && (
        <button className="btn mb-2 w-full" onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} /> Add cards to this bag
        </button>
      )}
      {items.length > 0 && (
        <button className={`btn btn-primary w-full ${bag ? 'mb-2' : 'mb-3'}`} onClick={() => startCheck('all')}>
          <Icon name="flip" size={18} />
          <span>
            Check cards one by one ({count})
            {bag && <span className="block text-xs font-normal opacity-80">{bag.lastCheckedAt ? `Last checked ${formatDate(bag.lastCheckedAt)}` : 'Never checked'}</span>}
          </span>
        </button>
      )}
      {bag && items.length > 0 && (
        <div className="card mb-3 flex flex-col gap-2 p-3 text-sm">
          {checkInfo.anyChecked &&
            (checkInfo.uncheckedCount > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <b>{checkInfo.uncheckedCount}</b> card{checkInfo.uncheckedCount === 1 ? '' : 's'} not checked yet: {checkInfo.ranges}
                </span>
                <button className="btn btn-sm btn-primary" onClick={() => startCheck('unchecked', checkInfo.unchecked.map((s) => s.id))}>
                  Check unchecked ({checkInfo.uncheckedCount})
                </button>
              </div>
            ) : (
              <span className="text-ok">✓ Every card in this bag has been checked.</span>
            ))}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              const from = Math.max(1, Number(rangeFrom) || 1);
              const to = Math.min(checkInfo.total, Number(rangeTo) || checkInfo.total);
              const ids = checkInfo.spans.filter((s) => s.to >= from && s.from <= to).map((s) => s.id);
              if (ids.length) startCheck('range', ids);
            }}
          >
            <span>Check cards</span>
            <input
              className="input w-20"
              type="number"
              inputMode="numeric"
              min={1}
              max={checkInfo.total}
              aria-label="From card"
              placeholder={String(checkInfo.unchecked[0]?.from ?? 1)}
              value={rangeFrom}
              onChange={(ev) => setRangeFrom(ev.target.value)}
            />
            <span>to</span>
            <input
              className="input w-20"
              type="number"
              inputMode="numeric"
              min={1}
              max={checkInfo.total}
              aria-label="To card"
              placeholder={String(checkInfo.total)}
              value={rangeTo}
              onChange={(ev) => setRangeTo(ev.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Check
            </button>
          </form>
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState icon="cards" title={isInbox ? 'Inbox is empty' : 'This bag is empty'} action={<Link className="btn" to="/import">Import cards</Link>}>
          {isInbox ? 'Cards imported to the Inbox wait here until you move them into bags.' : 'Imports with “Recommended bags” reuse empty bags first.'}
        </EmptyState>
      ) : (
        <>
          <div className="mb-2 flex items-center gap-2">
            <label className="flex min-h-[44px] items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[rgb(var(--accent))]"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.entry.id)))}
              />
              Select all
            </label>
            <span className="flex-1" />
            {view === 'grid' && <CardSizeControl />}
            {!isInbox && (
              <select className="select min-w-0 text-sm" aria-label="Sort cards" value={sort} onChange={(e) => setSort(e.target.value as BagSort)}>
                <option value="order">Bag order: card 1 first</option>
                <option value="reverse">Bag order: last card first</option>
                <option value="name">Name (A–Z)</option>
              </select>
            )}            <button className="icon-btn" aria-label={view === 'grid' ? 'List view' : 'Grid view'} onClick={() => setView(view === 'grid' ? 'list' : 'grid')}>
              <Icon name={view === 'grid' ? 'list' : 'grid'} />
            </button>
          </div>
          {view === 'list' ? (
            <ul className="card divide-y divide-line" ref={(el) => void (drag.listRef.current = el)} data-swipe="bag">
              {shownItems.map((i) => (
                <li
                  key={i.entry.id}
                  data-drag-id={i.entry.id}
                  className={`flex items-center gap-3 px-3 py-2 ${drag.dragging === i.entry.id ? 'relative z-10 rounded-lg bg-raised shadow-lg ring-2 ring-accent' : ''} ${drag.dragging && drag.dragging !== i.entry.id ? 'select-none' : ''}`}
                >
                  {canReorder && (
                    <button
                      type="button"
                      className="-ml-2 -mr-1 flex h-10 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-raised hover:text-ink focus-visible:text-ink"
                      aria-label={`Move ${i.name} (${positions.get(i.entry.id) ?? ''}): drag, or use the up and down arrow keys`}
                      title="Drag to change the order"
                      {...drag.handleProps(i.entry.id)}
                    >
                      <Icon name="grip" size={20} strokeWidth={3.2} />
                    </button>
                  )}
                  <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" aria-label={`Select ${i.name}`} checked={selected.has(i.entry.id)} onChange={() => toggle(i.entry.id)} />
                  {positions.size > 0 && <span className="w-12 shrink-0 text-right font-mono text-xs text-muted tabular-nums">{positions.get(i.entry.id)}</span>}
                  <Link to={i.card ? `/card/${i.card.id}` : '#'} className="w-10 shrink-0">
                    <CardImage card={i.card} name={i.name} lang={i.entry.language} />
                  </Link>
                  <Link to={i.card ? `/card/${i.card.id}` : '#'} className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{i.name}</span>
                      <FoilMark finish={i.entry.finish} />
                      <LangMark language={i.entry.language} />
                      {(() => {
                        const vf = valueFlag(i.card, i.entry.finish, settings);
                        return vf ? (
                          <span className={`shrink-0 rounded px-1 py-px text-[11px] font-bold leading-tight text-white ${vf.kind === 'binder' ? 'bg-danger' : 'bg-sky-500'}`} title={vf.kind === 'binder' ? 'Over your binder amount' : 'TCGplayer market price'}>
                            ${vf.price.toFixed(2)}
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <div className="truncate text-xs text-muted">
                      {i.card?.set.toUpperCase()} #{i.card?.collector_number}
                      {i.entry.condition !== 'NM' && ` · ${i.entry.condition}`}
                      {i.entry.tags.length > 0 && ` · ${i.entry.tags.map((t) => `#${t}`).join(' ')}`}
                    </div>
                  </Link>
                  {i.entry.quantity > 1 && (
                    <button
                      className="btn btn-sm px-2"
                      aria-label={`Remove one copy of ${i.name}`}
                      title="Remove one copy"
                      onClick={async () => {
                        await removeOneCopy([i.entry.id]);
                        toast.show({ message: `Removed one ${i.name} (${i.entry.quantity - 1} left)`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                      }}
                    >
                      −1
                    </button>
                  )}
                  <span className="font-semibold tabular-nums">×{i.entry.quantity}</span>
                  <button className="btn btn-sm px-2" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>
                    Edit
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <>
            <p className="mb-2 text-xs text-muted sm:hidden">Tap a card to see it big and swipe through; press and hold to select.</p>
            <div className="grid gap-2" style={{ gridTemplateColumns: cardColumns(px) }} data-swipe="bag">
              {items.map((i) => (
                <button
                  key={i.entry.id}
                  className={`relative rounded-lg p-0.5 ${selected.has(i.entry.id) ? 'ring-2 ring-accent' : ''}`}
                  data-swipe-id={selected.size === 0 && i.card ? i.card.id : undefined}
                  {...longPress.bind(i.entry.id)}
                  onClick={(e) => {
                    if (longPress.fired()) return e.preventDefault();
                    toggle(i.entry.id);
                  }}
                  aria-pressed={selected.has(i.entry.id)}
                  aria-label={`Select ${i.name}`}
                >
                  <CardImage card={i.card} name={i.name} lang={i.entry.language} />
                  <span className="absolute right-1 top-1 rounded bg-black/75 px-1 text-xs font-bold text-white">×{i.entry.quantity}</span>
                  {positions.size > 0 && <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-xs font-bold text-white">{positions.get(i.entry.id)}</span>}
                  <span className="absolute bottom-1 left-1 flex gap-0.5">
                    <FoilMark finish={i.entry.finish} />
                    <LangMark language={i.entry.language} />
                  </span>
                </button>
              ))}
            </div>
            </>
          )}
          {reservedItems.length > 0 && (
            <p className="mt-3 text-sm text-muted">
              {reservedItems.reduce((s, i) => s + i.entry.quantity, 0)} more cards from this bag are out with decks and still reserve their space.
            </p>
          )}
        </>
      )}

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-[64px] z-30 px-4 min-[900px]:bottom-4 min-[900px]:left-60">
          <div className="mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-accent/60 bg-raised p-2 shadow-xl">
            <span className="flex-1 px-2 text-sm">{selected.size} selected</span>
            <button
              className="btn btn-sm btn-danger"
              aria-label="Delete selected"
              onClick={async () => {
                // With duplicates selected, ask whether to remove one copy or all of them.
                if (items.some((i) => selected.has(i.entry.id) && i.entry.quantity > 1)) return setConfirmDelete(true);
                await deleteEntries([...selected]);
                setSelected(new Set());
                toast.show({ message: 'Deleted', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              }}
            >
              <Icon name="trash" size={16} />
            </button>
            <button className="btn btn-sm" onClick={() => setDialog('sell')} title="Record that you sold these, together for one price">
              <Icon name="trend" size={16} /> Sell
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setDialog('moveCards')}>
              <Icon name="move" size={16} /> Move out…
            </button>
          </div>
        </div>
      )}

      {editing && <EntryEditDialog item={editing} onClose={() => setEditing(null)} />}
      {confirmDelete && (
        <Dialog
          open
          onClose={() => setConfirmDelete(false)}
          title="Delete which copies?"
          footer={
            <>
              <button className="btn" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button
                className="btn flex-1"
                onClick={async () => {
                  await removeOneCopy([...selected]);
                  setSelected(new Set());
                  setConfirmDelete(false);
                  toast.show({ message: 'Removed one copy of each', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                }}
              >
                One copy of each
              </button>
              <button
                className="btn btn-danger flex-1"
                onClick={async () => {
                  await deleteEntries([...selected]);
                  setSelected(new Set());
                  setConfirmDelete(false);
                  toast.show({ message: 'Deleted', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                }}
              >
                All copies
              </button>
            </>
          }
        >
          <p className="text-sm">
            Some of the selected cards have more than one copy here (
            {items
              .filter((i) => selected.has(i.entry.id) && i.entry.quantity > 1)
              .slice(0, 4)
              .map((i) => `${i.name} ×${i.entry.quantity}`)
              .join(', ')}
            ). Remove just one copy of each, or every copy?
          </p>
        </Dialog>
      )}
      {adding && bag && <BagQuickAdd bagId={bag.id} label={label} onClose={() => setAdding(false)} />}
      {checking && (
        <BagCheck
          items={checkInfo.ordered}
          label={label}
          entryIds={checkMode.ids}
          onClose={() => setChecking(false)}
          onFinished={async () => {
            if (!bag) return;
            // A range check doesn't cover the whole bag, so it doesn't count as checking the bag.
            if (checkMode.kind !== 'range') await updateBag(bag.id, { lastCheckedAt: Date.now() }, `Checked ${label}`);
            toast.show({ message: checkMode.kind === 'range' ? 'Those cards are checked' : `${label} checked`, tone: 'success' });
          }}
        />
      )}
      {dialog === 'moveCards' && (
        <MoveDialog
          open
          onClose={() => setDialog(null)}
          moves={[...selected].map((id) => ({ entryId: id, max: items.find((i) => i.entry.id === id)?.entry.quantity }))}
          excludeBagId={bag?.id}
          onDone={() => setSelected(new Set())}
        />
      )}
      {dialog === 'edit' && bag && <EditBagDialog bag={bag} onClose={() => setDialog(null)} />}
      {dialog === 'bagInbox' && isInbox && (
        <BagInboxDialog items={selected.size ? items.filter((i) => selected.has(i.entry.id)) : items} onClose={() => setDialog(null)} onDone={() => setSelected(new Set())} />
      )}
      {dialog === 'overflow' && bag && slot && <OverflowDialog bag={bag} items={items} capacity={slot.capacity} onClose={() => setDialog(null)} />}
      {dialog === 'move' && bag && <MoveBagDialog bag={bag} onClose={() => setDialog(null)} />}
      {dialog === 'sell' && <SellDialog items={items.filter((i) => selected.has(i.entry.id))} wholeStacks onClose={() => setDialog(null)} onDone={() => setSelected(new Set())} />}
      {dialog === 'printings' && <PreconPrintingsDialog place="in this bag" stacks={items.map((i) => ({ entry: i.entry, name: i.name }))} onClose={() => setDialog(null)} />}
      {dialog === 'merge' && bag && (
        <Dialog
          open
          onClose={() => setDialog(null)}
          title={`Merge ${label} into another bag`}
          footer={
            <button
              className="btn btn-primary"
              disabled={!mergeDest}
              onClick={async () => {
                if (!mergeDest) return;
                await mergeBags(bag.id, mergeDest.id);
                setDialog(null);
                toast.show({ message: `Merged ${label} into ${labelOf(mergeDest.id)}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              }}
            >
              Merge {plural(count, 'card')}
            </button>
          }
        >
          <BagPicker includeInbox={false} value={mergeDest} onChange={setMergeDest} exclude={[bag.id]} label="Destination bag" />
          <p className="mt-2 text-sm text-muted">All cards move to the destination. Pulled cards from this bag will return there instead.</p>
        </Dialog>
      )}
      {dialog === 'delete' && bag && (
        <Dialog open onClose={() => setDialog(null)} title={`Delete ${label}?`}>
          <p className="mb-3 text-sm">What should happen to the {plural(count, 'card')} in it?</p>
          <div className="flex flex-col gap-2">
            <button
              className="btn"
              onClick={async () => {
                await deleteBag(bag.id, 'inbox');
                toast.show({ message: `Deleted ${label}; cards moved to the Inbox`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                navigate('/storage');
              }}
            >
              Delete bag, move cards to Inbox
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                await deleteBag(bag.id, 'delete');
                toast.show({ message: `Deleted ${label} and its cards`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                navigate('/storage');
              }}
            >
              Delete bag and its cards
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

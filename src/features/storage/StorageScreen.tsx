import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { BOX_TYPES, bagOrder, createBag, createBox, deleteBox, isEntryChecked, updateBox } from '../../db/repo';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { StorageTabs } from '../../components/StorageTabs';
import { Dialog } from '../../components/Dialog';
import { FillBar } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { fillStatus } from '../../storage/health';
import { formatMoney, unitPrice } from '../../lib/format';
import type { Box, BoxType } from '../../db/types';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { HealthCard } from './HealthCard';
import { formatLabel } from '../../lib/labels';
import { binderAdvice } from '../../prices/hold';
import { usePriceTrends } from '../../prices/trends';
import { hasRowLimits, rowLimit } from '../../storage/model';
import { CardImage } from '../../components/CardImage';
import type { Entry } from '../../db/types';

function BoxDialog({ open, onClose, box }: { open: boolean; onClose: () => void; box?: Box }) {
  const { boxes, bags, settings } = useCollection();
  const nextNumber = boxes.reduce((m, b) => Math.max(m, b.number), 0) + 1;
  const [name, setName] = useState(box?.name ?? '');
  const [type, setType] = useState<BoxType>(box?.type ?? 'monster3200');
  const [rows, setRows] = useState(box?.rows ?? 4);
  const [number, setNumber] = useState(box?.number ?? nextNumber);
  const [notes, setNotes] = useState(box?.notes ?? '');
  // '' = use the default from Settings.
  const [perRow, setPerRow] = useState(box?.bagsPerRow !== undefined ? String(box.bagsPerRow) : '');
  // Per-row overrides as typed ('' = same as the box).
  const [rowDraft, setRowDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(box?.rowBags ?? {}).map(([r, n]) => [r, String(n)])));
  const [showRows, setShowRows] = useState(hasRowLimits(box));
  const [error, setError] = useState<string | null>(null);
  const bagsPerRow = perRow.trim() === '' ? undefined : Math.max(0, Math.round(Number(perRow) || 0));
  const rowBags: Record<string, number> = {};
  for (const [r, v] of Object.entries(rowDraft)) if (v.trim() !== '' && Number(r) <= rows) rowBags[r] = Math.max(0, Math.round(Number(v) || 0));
  const limit = rowLimit({ bagsPerRow }, settings.maxBagsPerRow);
  const overfull = box
    ? Array.from({ length: rows }, (_, i) => i + 1)
        .map((r) => ({ r, n: bags.filter((b) => b.boxId === box.id && b.row === r).length, max: rowLimit({ bagsPerRow, rowBags }, settings.maxBagsPerRow, r) }))
        .filter((x) => x.max > 0 && x.n > x.max)
    : [];
  const save = async () => {
    setError(null);
    try {
      if (box) await updateBox(box.id, { name: name.trim() || `Box ${number}`, type, rows: Math.max(1, rows), bagsPerRow, rowBags, number, notes });
      else await createBox({ name, type, rows, bagsPerRow, rowBags, number, notes });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={box ? `Edit ${box.name}` : 'New box'}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save}>
            {box ? 'Save' : 'Create box'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Type
          <select
            className="select"
            value={type}
            onChange={(e) => {
              const t = e.target.value as BoxType;
              setType(t);
              setRows(BOX_TYPES.find((x) => x.value === t)?.rows ?? rows);
            }}
          >
            {BOX_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Box number (B#)
            <input className="input" type="number" min={1} value={number} onChange={(e) => setNumber(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Rows
            <input className="input" type="number" min={1} max={20} value={rows} onChange={(e) => setRows(Math.max(1, Number(e.target.value) || 1))} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Bags per row
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={0}
            max={500}
            placeholder={`Default: ${settings.maxBagsPerRow || 'no limit'}`}
            value={perRow}
            onChange={(e) => setPerRow(e.target.value)}
          />
          <span className="text-xs font-normal text-muted">
            How many team bags fit in one row of this box. When a row is full, new bags go to the next row. Leave blank to use the default from Settings
            ({settings.maxBagsPerRow || 'no limit'}); 0 = no limit.
          </span>
        </label>
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex min-h-[36px] items-center gap-2 font-medium">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={showRows} onChange={(e) => setShowRows(e.target.checked)} />
            Some rows hold a different number of bags
          </label>
          {showRows && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Array.from({ length: rows }, (_, i) => String(i + 1)).map((r) => (
                <label key={r} className="flex flex-col gap-1 text-xs font-medium">
                  Row {r}
                  <input
                    className="input"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={500}
                    aria-label={`Bags in row ${r}`}
                    placeholder={limit ? String(limit) : 'no limit'}
                    value={rowDraft[r] ?? ''}
                    onChange={(e) => setRowDraft((d) => ({ ...d, [r]: e.target.value }))}
                  />
                </label>
              ))}
              <p className="col-span-full text-xs text-muted">For rows of thicker (or thinner) bags. Blank = same as the box ({limit || 'no limit'}); 0 = no limit.</p>
            </div>
          )}
          {overfull.length > 0 && (
            <span className="text-xs font-normal text-warn">
              {overfull.map((x) => `Row ${x.r} already has ${x.n} bags (limit ${x.max})`).join(', ')}. Nothing is moved; only new bags follow the limit.
            </span>
          )}
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input className="input" placeholder={`Box ${number}`} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Notes
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}

/** How many bags fit in one row: set it to what's there now ("this row is full"), a number, or the box's setting. */
function RowLimitDialog({ box, row, onClose }: { box: Box; row: number; onClose: () => void }) {
  const { bags, settings } = useCollection();
  const toast = useToast();
  const own = box.rowBags?.[String(row)];
  const boxLimit = rowLimit(box, settings.maxBagsPerRow);
  const count = bags.filter((b) => b.boxId === box.id && b.row === row).length;
  const [value, setValue] = useState(own !== undefined ? String(own) : '');
  const save = async (v: number | undefined) => {
    const next = { ...(box.rowBags ?? {}) };
    if (v === undefined) delete next[String(row)];
    else next[String(row)] = v;
    await updateBox(box.id, { rowBags: next });
    toast.show({
      message: v === undefined ? `Row ${row} uses the box's setting again` : v ? `Row ${row} holds ${v} bag${v === 1 ? '' : 's'}` : `Row ${row} has no limit`,
      tone: 'success',
      action: { label: 'Undo', onClick: async () => void (await undoLast()) },
    });
    onClose();
  };
  const typed = value.trim() === '' ? undefined : Math.max(0, Math.round(Number(value) || 0));
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${box.name} · Row ${row}`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={() => save(typed)}>
            Save
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-muted">
          How many bags fit in this row. Thick bags take more room, so a row can hold fewer. When the row is full, new bags go to the next row. This row has <b className="text-ink">{count}</b> bag{count === 1 ? '' : 's'} now.
        </p>
        {count > 0 && (
          <button className="btn justify-start" onClick={() => save(count)}>
            <Icon name="check" size={18} /> This row is full now ({count} bag{count === 1 ? '' : 's'})
          </button>
        )}
        <div className="flex flex-col gap-1 font-medium">
          Bags in this row
          <div className="flex items-center gap-2">
            <button type="button" className="icon-btn border border-line" aria-label="One fewer" onClick={() => setValue(String(Math.max(0, (typed ?? (boxLimit || count)) - 1)))}>
              <Icon name="minus" size={18} />
            </button>
            <input className="input w-24 text-center" type="number" inputMode="numeric" min={0} max={500} aria-label="Bags in this row" placeholder={boxLimit ? String(boxLimit) : 'no limit'} value={value} onChange={(e) => setValue(e.target.value)} />
            <button type="button" className="icon-btn border border-line" aria-label="One more" onClick={() => setValue(String((typed ?? (boxLimit || count)) + 1))}>
              <Icon name="plus" size={18} />
            </button>
          </div>
          <span className="text-xs font-normal text-muted">Blank = same as the box ({boxLimit || 'no limit'}); 0 = no limit.</span>
        </div>
        {typed !== undefined && typed > 0 && count > typed && <p className="text-xs text-warn">The row already has {count} bags. Nothing is moved; only new bags follow the limit.</p>}
        {own !== undefined && (
          <button className="btn btn-ghost btn-sm w-fit" onClick={() => save(undefined)}>
            Use the box's setting ({boxLimit || 'no limit'})
          </button>
        )}
      </div>
    </Dialog>
  );
}

export default function StorageScreen() {
  const { boxes, bags, slots, labelOf, thresholds, settings, entries, cards, index } = useCollection();
  const trends = usePriceTrends();
  const [onlyLow, setOnlyLow] = useSessionState('storage.onlyLow', false);
  const [editing, setEditing] = useState<Box | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Box | null>(null);
  const [rowEditing, setRowEditing] = useState<{ boxId: string; row: number } | null>(null);
  const rowEditBox = rowEditing ? boxes.find((b) => b.id === rowEditing.boxId) : undefined;
  const toast = useToast();

  const bagValue = useMemo(() => {
    const v = new Map<string, number>();
    for (const e of entries) {
      if (e.locationType !== 'bag') continue;
      const p = unitPrice(cards.get(e.scryfallId), e.finish, settings) ?? 0;
      v.set(e.locationId, (v.get(e.locationId) ?? 0) + p * e.quantity);
    }
    return v;
  }, [entries, cards, settings]);

  // The front card of each bag (card 1), an easy way to recognise the bag.
  // Card-by-card check status per bag: how many cards are in it and how many are not checked yet.
  const checkStatus = useMemo(() => {
    const lastChecked = new Map(bags.map((b) => [b.id, b.lastCheckedAt]));
    const m = new Map<string, { cards: number; unchecked: number; anyChecked: boolean }>();
    for (const e of entries) {
      if (e.locationType !== 'bag') continue;
      const cur = m.get(e.locationId) ?? { cards: 0, unchecked: 0, anyChecked: false };
      const ok = isEntryChecked(e, lastChecked.get(e.locationId));
      cur.cards += e.quantity;
      if (ok) cur.anyChecked = true;
      else cur.unchecked += e.quantity;
      m.set(e.locationId, cur);
    }
    return m;
  }, [entries, bags]);

  const frontEntry = useMemo(() => {
    const m = new Map<string, Entry>();
    for (const e of entries) {
      if (e.locationType !== 'bag') continue;
      const cur = m.get(e.locationId);
      if (!cur || bagOrder(e, cur) < 0) m.set(e.locationId, e);
    }
    return m;
  }, [entries]);

  const sortedBoxes = [...boxes].sort((a, b) => a.number - b.number);
  const inboxCount = entries.filter((e) => e.locationType === 'inbox').reduce((s, e) => s + e.quantity, 0);
  const binderCount = entries.filter((e) => e.locationType === 'binder').reduce((s, e) => s + e.quantity, 0);
  // Cards to pull for the binder: over the amount, and the price has held (see Settings).
  const toBinder = useMemo(
    () => binderAdvice(index.items, settings.binderThreshold, settings.binderHoldDays, trends.data).toBinder.reduce((s, i) => s + i.entry.quantity, 0),
    [index, settings.binderThreshold, settings.binderHoldDays, trends.data],
  );
  const sumValue = (ids: { id: string }[]) => ids.reduce((t, b) => t + (bagValue.get(b.id) ?? 0), 0);

  if (!boxes.length) {
    return (
      <div>
        <PageHeader title="Storage" />
        <StorageTabs />
        <EmptyState icon="box" title="Create your first box" action={<button className="btn btn-primary" onClick={() => setEditing('new')}>New box</button>}>
          A Monster 3200 box holds 4 rows of team bags. Bags get IDs like B1-R2-07.
        </EmptyState>
        {editing && <BoxDialog open onClose={() => setEditing(null)} />}
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Storage">
        <Link className="btn btn-sm" to="/consolidate">
          <Icon name="merge" size={16} /> Consolidate
        </Link>
        <button className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          <Icon name="plus" size={16} /> Box
        </button>
      </PageHeader>
      <StorageTabs />
      <div className="mb-3 flex flex-col gap-3">
        <HealthCard />
        <div className="flex flex-wrap items-center gap-2">
          <label className="chip cursor-pointer">
            <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--accent))]" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
            Show only low/empty bags
          </label>
          <Link to="/bag/inbox" className="chip">
            Inbox · {inboxCount}
          </Link>
          <Link to="/binder" className={`chip ${toBinder ? 'border-accent text-accent' : ''}`}>
            Binder · {binderCount}
            {toBinder > 0 && ` · ${toBinder} over $${settings.binderThreshold.toFixed(2)} to pull`}
          </Link>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {sortedBoxes.map((box) => {
          const boxSlots = slots.filter((s) => s.boxId === box.id);
          const total = boxSlots.reduce((s, b) => s + b.physical, 0);
          const boxValue = sumValue(boxSlots);
          return (
            <section key={box.id} className="card overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                <h2 className="font-bold">{box.name}</h2>
                <span className="text-xs text-muted">
                  B{box.number} · {BOX_TYPES.find((t) => t.value === box.type)?.label} · {boxSlots.length} bags · {total} cards ·{' '}
                  <b className="font-semibold text-ink">{formatMoney(boxValue, settings.currency)}</b>
                  {rowLimit(box, settings.maxBagsPerRow) ? ` · ${rowLimit(box, settings.maxBagsPerRow)} per row` : ''}
                  {hasRowLimits(box) ? ' (some rows differ)' : ''}
                </span>
                <span className="flex-1" />
                <Link className="btn btn-sm" to={`/labels?box=${box.id}`} aria-label={`Print labels for ${box.name}`}>
                  <Icon name="print" size={16} />
                </Link>
                <button className="btn btn-sm" onClick={() => setEditing(box)} aria-label={`Edit ${box.name}`}>
                  <Icon name="settings" size={16} />
                </button>
                <button className="btn btn-sm btn-danger" onClick={() => setDeleting(box)} aria-label={`Delete ${box.name}`}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
              <div className="flex flex-col divide-y divide-line">
                {Array.from({ length: box.rows }, (_, i) => i + 1).map((row) => {
                  const rowSlots = boxSlots.filter((s) => s.row === row).sort((a, b) => a.position - b.position);
                  const limit = rowLimit(box, settings.maxBagsPerRow, row);
                  const ownLimit = box.rowBags?.[String(row)] !== undefined;
                  const full = limit > 0 && rowSlots.length >= limit;
                  const shown = onlyLow ? rowSlots.filter((s) => ['low', 'empty'].includes(fillStatus(s, thresholds))) : rowSlots;
                  return (
                    <div key={row} className="p-3">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-muted">Row {row}</span>
                        <button
                          type="button"
                          className={`rounded px-1 text-xs tabular-nums underline decoration-dotted underline-offset-2 hover:bg-raised ${ownLimit ? 'font-semibold text-ink' : 'text-muted'}`}
                          aria-label={`Row ${row}: ${rowSlots.length}${limit ? ` of ${limit}` : ''} bags. Change how many fit`}
                          title="Change how many bags fit in this row"
                          onClick={() => setRowEditing({ boxId: box.id, row })}
                        >
                          {limit > 0 ? `${rowSlots.length}/${limit} bags` : `${rowSlots.length} bags · no limit`}
                        </button>
                        {full && (
                          <span className="rounded bg-raised px-1.5 text-[10px] font-bold uppercase leading-4 text-muted" title="This row has reached its bags-per-row limit">
                            Row full
                          </span>
                        )}
                        {rowSlots.length > 0 && (
                          <span className="text-xs font-semibold tabular-nums" title={`Value of the cards in row ${row}`}>
                            {formatMoney(sumValue(rowSlots), settings.currency)}
                          </span>
                        )}
                        <span className="flex-1" />
                        <button
                          className="btn btn-sm btn-ghost"
                          disabled={full}
                          title={full ? `Row ${row} is full (${limit} bags). Tap the bag count next to "Row ${row}" to change how many fit.` : undefined}
                          onClick={async () => {
                            const bag = await createBag({ boxId: box.id, row });
                            toast.show({ message: `Created ${formatLabel(settings.labelFormat, box.number, row, bag.position)}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                          }}
                        >
                          <Icon name="plus" size={16} /> Bag
                        </button>
                      </div>
                      {shown.length === 0 ? (
                        <p className="text-xs text-muted">{rowSlots.length ? 'No low or empty bags here.' : 'No bags in this row yet.'}</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                          {shown.map((s) => {
                            const st = fillStatus(s, thresholds);
                            const label = labelOf(s.id);
                            return (
                              <Link
                                key={s.id}
                                to={`/bag/${encodeURIComponent(label)}`}
                                className={`flex flex-col gap-1.5 rounded-lg border p-2 hover:bg-raised ${st === 'empty' ? 'border-dashed border-muted/60 bg-transparent' : st === 'low' ? 'border-warn/60' : 'border-line bg-bg/40'}`}
                              >
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="label-tag shrink-0 whitespace-nowrap text-xs">{label}</span>
                                  {(() => {
                                    const cs = checkStatus.get(s.id);
                                    if (!cs || !cs.anyChecked) return null;
                                    return cs.unchecked === 0 ? (
                                      <span className="rounded bg-ok/20 px-1 text-[11px] font-bold leading-4 text-ok" title="Every card checked" aria-label="Every card checked">
                                        ✓
                                      </span>
                                    ) : (
                                      <span className="whitespace-nowrap rounded bg-warn/20 px-1 text-[10px] font-bold leading-4 text-warn" title={`${cs.unchecked} card${cs.unchecked === 1 ? '' : 's'} not checked yet`}>
                                        ✓ {cs.unchecked} to check
                                      </span>
                                    );
                                  })()}
                                  {st === 'low' && (
                                    <span className="ml-auto rounded bg-warn/20 px-1 text-[10px] font-bold uppercase text-warn" title="Low">
                                      Low
                                    </span>
                                  )}
                                  {st === 'empty' && <span className="ml-auto rounded bg-raised px-1 text-[10px] font-bold uppercase text-muted">Empty</span>}
                                  {s.status !== 'open' && st !== 'low' && st !== 'empty' && <span className="ml-auto text-[10px] uppercase text-muted">{s.status}</span>}
                                </div>
                                {(() => {
                                  const fe = frontEntry.get(s.id);
                                  const fc = fe ? cards.get(fe.scryfallId) : undefined;
                                  return fe ? (
                                    <div className="flex min-w-0 items-center gap-1.5" title="Front card">
                                      <CardImage card={fc} name={fc?.name ?? ''} className="w-7 shrink-0" lang={fe.language} />
                                      <span className="min-w-0 truncate text-xs">{fc?.name ?? 'Loading…'}</span>
                                    </div>
                                  ) : null;
                                })()}
                                <FillBar bag={s} thresholds={thresholds} />
                                <div className="flex justify-between text-[11px] text-muted">
                                  <span className="tabular-nums">
                                    {s.physical}
                                    {s.reserved ? `+${s.reserved}` : ''}/{s.capacity}
                                  </span>
                                  <span>{formatMoney(bagValue.get(s.id) ?? 0, settings.currency)}</span>
                                </div>
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {editing && <BoxDialog open onClose={() => setEditing(null)} box={editing === 'new' ? undefined : editing} />}
      {rowEditing && rowEditBox && <RowLimitDialog box={rowEditBox} row={rowEditing.row} onClose={() => setRowEditing(null)} />}
      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        footer={
          <>
            <button className="btn" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!deleting) return;
                await deleteBox(deleting.id);
                setDeleting(null);
                toast.show({ message: 'Box deleted; its cards are in the Inbox', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              }}
            >
              Delete box
            </button>
          </>
        }
      >
        <p className="text-sm">All bags in this box are deleted and their cards move to the Inbox. You can undo this.</p>
      </Dialog>
    </div>
  );
}

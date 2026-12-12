import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useCollection } from '../../db/hooks';
import { sellCards } from '../../db/repo';
import { undoLast } from '../../db/write';
import { formatMoney, unitPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { splitPrice } from '../../sell/sale';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** A yyyy-mm-dd day as a time: noon that day (now, for today). */
export function dayToTime(day: string): number {
  if (day === today()) return Date.now();
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, 12).getTime();
}

/**
 * "Sell": records what you sold a card for, or several cards in one deal for one price. The cards leave
 * the collection and are kept on the Sold page with the price (a deal's price is shared out over its
 * cards by market value).
 */
export function SellDialog({ items, wholeStacks = false, onClose, onDone }: { items: SearchItem[]; /** Start with every copy of each stack (a selection) rather than one. */ wholeStacks?: boolean; onClose: () => void; onDone?: () => void }) {
  const { settings } = useCollection();
  const toast = useToast();
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.entry.id, wholeStacks ? i.entry.quantity : 1])));
  const each = (i: SearchItem) => unitPrice(i.card, i.entry.finish, settings) ?? 0;
  const market = items.reduce((a, i) => a + each(i) * (qty[i.entry.id] ?? 0), 0);
  const [price, setPrice] = useState(() => (market ? market.toFixed(2) : ''));
  const [touched, setTouched] = useState(false);
  const [day, setDay] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const total = Number(price.replace(',', '.'));
  const valid = price.trim() !== '' && Number.isFinite(total) && total >= 0;
  const cards = items.reduce((a, i) => a + (qty[i.entry.id] ?? 0), 0);
  const multi = items.length > 1 || cards > 1;
  const shares = useMemo(() => (valid ? splitPrice(total, items.map((i) => each(i) * (qty[i.entry.id] ?? 0))) : []), [valid, total, items, qty]); // eslint-disable-line react-hooks/exhaustive-deps
  const money = (n: number) => formatMoney(n, settings.currency);

  const setQ = (i: SearchItem, q: number) => {
    const next = { ...qty, [i.entry.id]: Math.max(0, Math.min(i.entry.quantity, q)) };
    setQty(next);
    // Until you type a price, it follows the market value of what's in the deal.
    if (!touched) {
      const m = items.reduce((a, x) => a + each(x) * (next[x.entry.id] ?? 0), 0);
      setPrice(m ? m.toFixed(2) : '');
    }
  };

  const save = async () => {
    if (!valid || !cards) return;
    setBusy(true);
    try {
      await sellCards(
        items.map((i) => ({ entryId: i.entry.id, quantity: qty[i.entry.id] ?? 0, market: each(i) * (qty[i.entry.id] ?? 0), from: i.locationLabel })),
        { total, at: dayToTime(day), note, currency: settings.currency },
      );
      toast.show({
        message: `Sold ${cards === 1 ? items.find((i) => qty[i.entry.id])?.name : `${cards} cards`} for ${money(total)}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
      onDone?.();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={multi ? `Sell ${cards} cards` : `Sell ${items[0]?.name ?? 'a card'}`}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !valid || !cards} onClick={save}>
            Sold for {valid ? money(total) : '…'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <ul className="flex max-h-[40vh] flex-col overflow-y-auto rounded-lg border border-line">
          {items.map((i, n) => {
            const q = qty[i.entry.id] ?? 0;
            return (
              <li key={i.entry.id} className={`flex items-center gap-2 border-b border-line px-2 py-1.5 last:border-0 ${q ? '' : 'opacity-50'}`}>
                <div className="w-8 shrink-0">
                  <CardImage card={i.card} name={i.name} lang={i.entry.language} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {i.name} {i.entry.finish !== 'nonfoil' && <FoilMark finish={i.entry.finish} />}
                  </div>
                  <div className="truncate text-xs text-muted">
                    {i.card ? `${i.card.set.toUpperCase()} #${i.card.collector_number} · ` : ''}
                    {i.locationLabel} · {money(each(i))} each
                  </div>
                </div>
                {i.entry.quantity > 1 && (
                  <div className="flex items-center gap-1">
                    <button className="icon-btn h-8 w-8 border border-line" aria-label={`One fewer ${i.name}`} onClick={() => setQ(i, q - 1)} disabled={q <= 0}>
                      <Icon name="minus" size={14} />
                    </button>
                    <span className="w-10 text-center text-sm tabular-nums">
                      {q}/{i.entry.quantity}
                    </span>
                    <button className="icon-btn h-8 w-8 border border-line" aria-label={`One more ${i.name}`} onClick={() => setQ(i, q + 1)} disabled={q >= i.entry.quantity}>
                      <Icon name="plus" size={14} />
                    </button>
                  </div>
                )}
                {items.length > 1 && (
                  <button className="icon-btn h-8 w-8" aria-label={q ? `Leave ${i.name} out of the deal` : `Put ${i.name} back in the deal`} onClick={() => setQ(i, q ? 0 : 1)}>
                    <Icon name={q ? 'close' : 'plus'} size={14} />
                  </button>
                )}
                {multi && <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted">{q && shares[n] !== undefined ? money(shares[n]) : ''}</span>}
              </li>
            );
          })}
        </ul>

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {multi ? 'Sold for, all together' : 'Sold for'}
            <input
              className="input w-36 text-lg tabular-nums"
              inputMode="decimal"
              value={price}
              onChange={(e) => {
                setTouched(true);
                setPrice(e.target.value);
              }}
              autoFocus
              aria-label="Price"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Date
            <input className="input" type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value || today())} />
          </label>
          <div className="pb-2 text-xs text-muted">
            Market {money(market)}
            {valid && market > 0 && Math.abs(total - market) >= 0.01 && (
              <span className={total >= market ? 'text-ok' : 'text-warn'}>
                {' '}
                ({total >= market ? '+' : '−'}
                {money(Math.abs(total - market))})
              </span>
            )}
          </div>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Note <span className="text-xs text-muted">(optional: who to, where, shipping…)</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. LGS trade night, eBay" />
        </label>
        <p className="text-xs text-muted">
          {multi ? 'The price is shared out over the cards by their market value. ' : ''}
          The {cards === 1 ? 'card leaves' : 'cards leave'} your collection and {cards === 1 ? 'is' : 'are'} kept on the{' '}
          <Link className="underline" to="/sold" onClick={onClose}>
            Sold
          </Link>{' '}
          page.
        </p>
      </div>
    </Dialog>
  );
}

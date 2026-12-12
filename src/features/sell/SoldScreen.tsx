import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useCollection } from '../../db/hooks';
import { editSale, undoSale } from '../../db/repo';
import { undoLast } from '../../db/write';
import { formatMoney, plural } from '../../lib/format';
import { groupDeals, type Deal } from '../../sell/sale';
import { dayToTime } from './SellDialog';

const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Everything you've sold: each sale (one card or a deal), what it went for, and the totals. */
export default function SoldScreen() {
  const { sold, cards, settings, loaded } = useCollection();
  const toast = useToast();
  const deals = useMemo(() => groupDeals(sold), [sold]);
  const [editing, setEditing] = useState<Deal | null>(null);
  const money = (n: number) => formatMoney(n, settings.currency);

  const year = new Date().getFullYear();
  const sum = (ds: Deal[]) => ds.reduce((a, d) => a + d.total, 0);
  const thisYear = deals.filter((d) => new Date(d.at).getFullYear() === year);
  const priced = deals.filter((d) => d.market > 0);
  const vsMarket = sum(priced) - priced.reduce((a, d) => a + d.market, 0);

  if (!loaded) return null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Sold" />
      {!deals.length ? (
        <EmptyState icon="trend" title="Nothing sold yet">
          Use <b>Sell</b> on a card's copies (on its page), or select cards in Search or a bag and choose <b>Sell</b> for a deal of several at one price. They leave your collection and show up here with what they went for.
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="All time" value={money(sum(deals))} sub={plural(deals.reduce((a, d) => a + d.cards, 0), 'card')} />
            <Stat label={String(year)} value={money(sum(thisYear))} sub={plural(thisYear.reduce((a, d) => a + d.cards, 0), 'card')} />
            <Stat label="Sales" value={String(deals.length)} sub={(() => {
              const n = deals.filter((d) => d.cards > 1).length;
              return n ? `${n} ${n === 1 ? 'deal' : 'deals'} of several cards` : 'one card each';
            })()} />
            <Stat label="Against market" value={`${vsMarket >= 0 ? '+' : '−'}${money(Math.abs(vsMarket))}`} sub="when sold" tone={vsMarket >= 0 ? 'text-ok' : 'text-warn'} />
          </div>
          <ul className="flex flex-col gap-3">
            {deals.map((d) => (
              <li key={d.id} className="card p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-lg font-semibold tabular-nums">{formatMoney(d.total, d.currency as typeof settings.currency)}</span>
                  <span className="text-sm text-muted">
                    {new Date(d.at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })} · {plural(d.cards, 'card')}
                    {d.market > 0 && ` · market ${money(d.market)}`}
                    {d.paid !== undefined && ` · paid ${money(d.paid)} (${d.total - d.paid >= 0 ? '+' : '−'}${money(Math.abs(d.total - d.paid))})`}
                  </span>
                  {d.note && <span className="text-sm italic">“{d.note}”</span>}
                  <span className="flex-1" />
                  <button className="btn btn-sm btn-ghost" onClick={() => setEditing(d)}>
                    Edit
                  </button>
                  <button
                    className="btn btn-sm btn-ghost"
                    title="It didn't happen: the cards go back to your Inbox, to be bagged again"
                    onClick={async () => {
                      const n = await undoSale(d.id, 'inbox');
                      toast.show({ message: `${plural(n, 'card')} back in the Inbox`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                    }}
                  >
                    <Icon name="inbox" size={16} /> Put back
                  </button>
                </div>
                <ul className="flex flex-col gap-1">
                  {d.stacks.map((e) => {
                    const c = cards.get(e.scryfallId);
                    return (
                      <li key={e.id} className="flex items-center gap-2 text-sm">
                        <Link to={`/card/${e.scryfallId}`} className="w-7 shrink-0">
                          <CardImage card={c} name={c?.name ?? ''} lang={e.language} />
                        </Link>
                        <Link to={`/card/${e.scryfallId}`} className="min-w-0 flex-1 truncate hover:underline">
                          {e.quantity > 1 ? `${e.quantity}× ` : ''}
                          {c?.name ?? 'Card'} {e.finish !== 'nonfoil' && <FoilMark finish={e.finish} />}
                          <span className="text-xs text-muted">
                            {' '}
                            {c ? `${c.set.toUpperCase()} #${c.collector_number}` : ''}
                            {e.sale?.from ? ` · from ${e.sale.from}` : ''}
                          </span>
                        </Link>
                        {(d.stacks.length > 1 || d.cards > 1) && <span className="shrink-0 tabular-nums text-muted">{money(e.sale?.price ?? 0)}</span>}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && <EditSale deal={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="card p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-xl font-bold tabular-nums ${tone ?? ''}`}>{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}

function EditSale({ deal, onClose }: { deal: Deal; onClose: () => void }) {
  const toast = useToast();
  const [price, setPrice] = useState(deal.total.toFixed(2));
  const [day, setDay] = useState(dayOf(deal.at));
  const [note, setNote] = useState(deal.note ?? '');
  const total = Number(price.replace(',', '.'));
  const valid = price.trim() !== '' && Number.isFinite(total) && total >= 0;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit sale"
      footer={
        <>
          <button
            className="btn btn-danger mr-auto"
            title="Remove the record and the cards (they're gone)"
            onClick={async () => {
              await undoSale(deal.id, 'forget');
              toast.show({ message: 'Sale removed', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
              onClose();
            }}
          >
            <Icon name="trash" size={16} /> Remove
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!valid}
            onClick={async () => {
              await editSale(deal.id, { total, at: day === dayOf(deal.at) ? undefined : dayToTime(day), note });
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Sold for
            <input className="input w-36 tabular-nums" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Date
            <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value || day)} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Note
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}

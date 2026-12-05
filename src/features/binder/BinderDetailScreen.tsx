import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { useCollection } from '../../db/hooks';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { formatMoney, unitPrice } from '../../lib/format';
import { bindersOf } from '../../storage/binders';
import { BinderDialog } from './BinderDialog';
import { BinderPages } from './BinderPages';
import { PullIntoDialog } from '../pull/PullIntoDialog';

/** One physical binder: its pages, laid out like the real thing. */
export default function BinderDetailScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { index, settings } = useCollection();
  const binder = useMemo(() => bindersOf(settings).find((b) => b.id === id), [settings, id]);
  const items = useMemo(() => index.items.filter((i) => i.entry.locationType === 'binder' && i.entry.locationId === id), [index, id]);
  const [editing, setEditing] = useState(false);
  const [pulling, setPulling] = useState(false);

  if (!binder) {
    return (
      <div>
        <PageHeader title="Binder" back={() => navigate('/binder')} />
        <EmptyState icon="layers" title="Binder not found" />
      </div>
    );
  }
  const value = items.reduce((s, i) => s + (unitPrice(i.card, i.entry.finish, settings) ?? 0) * i.entry.quantity, 0);
  return (
    <div>
      <PageHeader title={binder.name} back={() => navigate('/binder')}>
        <span className="text-sm tabular-nums text-muted">{formatMoney(value, settings.currency)}</span>
        <button className="btn btn-sm" onClick={() => setPulling(true)} title="Paste a list of cards: your copies come out of the bags, Inbox and other binders">
          <Icon name="pull" size={16} /> Pull a list in
        </button>
        <Link className="btn btn-sm" to={`/share?binder=${encodeURIComponent(binder.id)}`}>
          <Icon name="copy" size={16} /> Share
        </Link>
      </PageHeader>
      <BinderPages binder={binder} items={items} onEdit={() => setEditing(true)} />
      {pulling && <PullIntoDialog dest={{ type: 'binder', id: binder.id }} onClose={() => setPulling(false)} />}
      {editing && <BinderDialog binder={binder} onClose={() => setEditing(false)} onDeleted={() => navigate('/binder')} />}
    </div>
  );
}

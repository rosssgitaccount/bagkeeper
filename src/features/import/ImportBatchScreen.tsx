import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { db } from '../../db/db';
import { undoImport } from '../../db/repo';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { formatDateTime, plural } from '../../lib/format';
import { ImportSummary } from './ImportSummary';

/** Sorting instructions for a past import, so you can come back to them after leaving the import. */
export default function ImportBatchScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const batch = useLiveQuery(() => db.importBatches.get(id), [id], null);
  const [confirm, setConfirm] = useState(false);

  if (batch === null) return null;
  if (!batch) {
    return (
      <div>
        <PageHeader title="Import not found" back={() => navigate(-1)} />
        <EmptyState icon="history" title="That import isn't here" action={<Link className="btn" to="/import/history">Import history</Link>} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Sorting instructions" back={() => navigate(-1)}>
        <Link className="btn btn-sm" to="/import/history">
          <Icon name="history" size={16} /> All imports
        </Link>
      </PageHeader>
      <p className="mb-3 text-sm text-muted">
        {plural(batch.counts.cards, 'card')} · {batch.source}
        {batch.filename ? ` · ${batch.filename}` : ''} · {formatDateTime(batch.date)}
      </p>
      <ImportSummary batch={batch} />
      {!batch.undone && (
        <button className="btn btn-danger" onClick={() => setConfirm(true)}>
          <Icon name="undo" size={18} /> Undo this import
        </button>
      )}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Undo this import?"
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                await undoImport(batch.id);
                setConfirm(false);
                toast.show({ message: 'Import undone', tone: 'success' });
              }}
            >
              Undo import
            </button>
          </>
        }
      >
        <p className="text-sm">Removes the {plural(batch.counts.cards, 'card')} this import added (wherever they are now) and deletes bags it created if they end up empty.</p>
      </Dialog>
    </div>
  );
}

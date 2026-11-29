import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate } from 'react-router-dom';
import { db } from '../../db/db';
import { undoImport } from '../../db/repo';
import { useCollection } from '../../db/hooks';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { BagLabel } from '../../components/BagLabel';
import { formatDateTime } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { Icon } from '../../components/Icon';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { ImportBatch } from '../../db/types';

export default function ImportHistory() {
  const batches = useLiveQuery(() => db.importBatches.orderBy('date').reverse().toArray(), []);
  const { labelOf, bags } = useCollection();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirm, setConfirm] = useState<ImportBatch | null>(null);
  const bagIds = new Set(bags.map((b) => b.id));
  return (
    <div>
      <PageHeader title="Import history" back={() => navigate(-1)} />
      {batches && batches.length === 0 && (
        <EmptyState icon="history" title="No imports yet" action={<Link className="btn btn-primary" to="/import">Import cards</Link>} />
      )}
      <ul className="flex flex-col gap-2">
        {batches?.map((b) => (
          <li key={b.id} className={`card p-3 ${b.undone ? 'opacity-60' : ''}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{b.counts.cards} cards</span>
              <span className="text-sm text-muted">
                {b.source}
                {b.filename ? ` · ${b.filename}` : ''} · {formatDateTime(b.date)}
              </span>
              <span className="flex-1" />
              {b.undone ? (
                <span className="text-xs font-semibold uppercase text-muted">Undone</span>
              ) : (
                <button className="btn btn-sm btn-danger" onClick={() => setConfirm(b)}>
                  <Icon name="undo" size={16} /> Undo import
                </button>
              )}
            </div>
            {b.targetBagIds.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {b.targetBagIds.filter((id) => bagIds.has(id)).map((id) => (
                  <BagLabel key={id} label={labelOf(id)} size="sm" to={`/bag/${encodeURIComponent(labelOf(id))}`} />
                ))}
              </div>
            )}
            {b.instructions && b.instructions.length > 0 && !b.undone && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-muted">Split instructions</summary>
                <ol className="mt-1 list-decimal pl-5">
                  {b.instructions.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ol>
              </details>
            )}
          </li>
        ))}
      </ul>
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Undo this import?"
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!confirm) return;
                await undoImport(confirm.id);
                setConfirm(null);
                toast.show({ message: 'Import undone', tone: 'success' });
              }}
            >
              Undo import
            </button>
          </>
        }
      >
        <p className="text-sm">
          Removes the {confirm?.counts.cards} cards this import added (wherever they are now) and deletes bags it created if they end up empty.
        </p>
      </Dialog>
    </div>
  );
}

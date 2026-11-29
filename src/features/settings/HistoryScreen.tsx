import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { db } from '../../db/db';
import { undoHistory, HISTORY_LIMIT } from '../../db/write';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { formatDateTime } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { Icon } from '../../components/Icon';

export default function HistoryScreen() {
  const items = useLiveQuery(() => db.history.orderBy('at').reverse().toArray(), []);
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <div>
      <PageHeader title="Undo history" back={() => navigate(-1)} />
      <p className="mb-3 text-sm text-muted">The last {HISTORY_LIMIT} changes. Undoing restores each affected item to how it was before that action.</p>
      {items && !items.length && <EmptyState icon="history" title="Nothing to undo yet" />}
      <ul className="flex flex-col gap-2">
        {items?.map((h) => (
          <li key={h.id} className={`card flex items-center gap-3 p-3 ${h.undone ? 'opacity-50' : ''}`}>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{h.label}</div>
              <div className="text-xs text-muted">
                {formatDateTime(h.at)} · {h.changes.length} item(s)
              </div>
            </div>
            {h.undone ? (
              <span className="text-xs font-semibold uppercase text-muted">Undone</span>
            ) : (
              <button
                className="btn btn-sm"
                onClick={async () => {
                  await undoHistory(h.id);
                  toast.show({ message: `Undid “${h.label}”`, tone: 'success' });
                }}
              >
                <Icon name="undo" size={16} /> Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

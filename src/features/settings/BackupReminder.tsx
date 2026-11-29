import { Link } from 'react-router-dom';
import { useCollection, useMeta } from '../../db/hooks';
import { setMeta } from '../../db/db';

const FOURTEEN_DAYS = 14 * 24 * 60 * 60 * 1000;

/** Dismissible nudge after every 5 imports or 14 days without a backup. */
export function BackupReminder() {
  const { entries } = useCollection();
  const imports = useMeta<number>('importsSinceBackup', 0);
  const lastBackup = useMeta<number>('lastBackupAt', 0);
  const dismissedAt = useMeta<number>('backupReminderDismissedAt', 0);
  const firstSeen = useMeta<number>('firstRunAt', 0);
  if (!entries.length) return null;
  const since = Math.max(lastBackup, dismissedAt, firstSeen);
  const due = imports >= 5 || (since > 0 && Date.now() - since > FOURTEEN_DAYS);
  if (!due) return null;
  return (
    <div className="card flex flex-wrap items-center gap-3 border-accent/50 p-3 text-sm">
      <div className="min-w-0 flex-1">
        <strong>Time for a backup.</strong>{' '}
        <span className="text-muted">{imports >= 5 ? `${imports} imports since your last backup.` : "It's been over 2 weeks since your last backup."}</span>
      </div>
      <Link to="/settings#backup" className="btn btn-sm btn-primary">
        Back up now
      </Link>
      <button
        className="btn btn-sm btn-ghost"
        onClick={async () => {
          await setMeta('backupReminderDismissedAt', Date.now());
          await setMeta('importsSinceBackup', 0);
        }}
      >
        Later
      </button>
    </div>
  );
}

import { Link } from 'react-router-dom';
import type { ImportBatch } from '../../db/types';
import { useCollection, useMeta } from '../../db/hooks';
import { BagLabel } from '../../components/BagLabel';
import { Icon } from '../../components/Icon';
import { PREPRINTED_KEY } from '../../lib/labels';

/**
 * What an import did and how to sort the physical stack: the binder pull, then each bag's range
 * with its first and last card. Shown right after an import and again from Import history.
 */
export function ImportSummary({ batch }: { batch: ImportBatch }) {
  const { labelOf, bags } = useCollection();
  const preprinted = useMeta<string[]>(PREPRINTED_KEY, []);
  const existing = new Set(bags.map((b) => b.id));
  const bagIds = batch.targetBagIds.filter((id) => existing.has(id));
  const toBinder = batch.counts.binder ?? 0;
  const bagged = batch.counts.cards - toBinder;
  const created = batch.createdBagIds.filter((id) => existing.has(id));
  const toPrint = created.filter((id) => !preprinted.includes(labelOf(id)));
  const ahead = created.length - toPrint.length;

  return (
    <>
      <div className="card mb-4 p-4">
        <p className="text-lg font-semibold">
          {bagged > 0 && (
            <>
              {bagged} card{bagged === 1 ? '' : 's'} added
              {bagIds.length ? (
                <>
                  {' '}
                  to{' '}
                  {bagIds.map((id, i) => (
                    <span key={id}>
                      {i > 0 && ', '}
                      <BagLabel label={labelOf(id)} to={`/bag/${encodeURIComponent(labelOf(id))}`} size="sm" />
                    </span>
                  ))}
                </>
              ) : (
                ' to the Inbox'
              )}
            </>
          )}
          {toBinder > 0 && (
            <>
              {bagged > 0 ? ' and ' : ''}
              <Link className="text-accent underline" to="/binder">
                {toBinder} {bagged > 0 ? '' : `card${toBinder === 1 ? '' : 's'} added `}to the Binder
              </Link>
            </>
          )}
        </p>
        {(batch.counts.unresolved > 0 || batch.counts.skipped > 0) && (
          <p className="mt-1 text-sm text-warn">
            {batch.counts.unresolved} unresolved and {batch.counts.skipped} skipped lines were not imported.
          </p>
        )}
        {batch.undone && <p className="mt-1 text-sm font-semibold text-warn">This import was undone. These cards are no longer in your collection.</p>}
      </div>

      {batch.instructions && batch.instructions.length > 0 && (
        <div className="card mb-4 p-4">
          <h2 className="section-title mb-2">Sort your stack</h2>
          <ol className="flex flex-col gap-2">
            {batch.instructions.map((line, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-raised text-xs font-bold">{i + 1}</span>
                <span>{line}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {!batch.undone && (toPrint.length > 0 || ahead > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {toPrint.length > 0 && (
            <Link className="btn btn-primary" to={`/labels?bags=${toPrint.join(',')}`}>
              <Icon name="print" size={18} /> Print {toPrint.length} new label{toPrint.length === 1 ? '' : 's'}
            </Link>
          )}
          {ahead > 0 && (
            <span className="text-sm text-muted">
              {ahead} new bag label{ahead === 1 ? ' was' : 's were'} printed ahead; use {ahead === 1 ? 'it' : 'them'}.
            </span>
          )}
        </div>
      )}
    </>
  );
}

import { MAPPABLE_FIELDS, type ColumnMapping, type MappedField } from '../../import/types';
import { readCsv } from '../../import/csv';
import { useMemo } from 'react';

/** Dropdown per column for unknown CSVs. */
export function ColumnMapper({ text, mapping, onChange }: { text: string; mapping: ColumnMapping; onChange: (m: ColumnMapping) => void }) {
  const table = useMemo(() => readCsv(text), [text]);
  const sample = table.records.slice(0, 3);
  const hasName = Object.values(mapping).some((f) => f === 'name' || f === 'scryfallId');
  return (
    <div>
      <p className="mb-3 text-sm text-muted">We didn't recognize this CSV. Tell us what each column holds; we'll remember it for files with the same columns.</p>
      <div className="flex flex-col gap-2">
        {table.headers.map((h) => (
          <div key={h} className="card flex flex-wrap items-center gap-2 p-2">
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-sm font-semibold">{h}</div>
              <div className="truncate text-xs text-muted">{sample.map((r) => r[h]).filter(Boolean).join(' · ') || '—'}</div>
            </div>
            <select
              className="select"
              aria-label={`Field for column ${h}`}
              value={mapping[h] ?? 'ignore'}
              onChange={(e) => onChange({ ...mapping, [h]: e.target.value as MappedField })}
            >
              {MAPPABLE_FIELDS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      {!hasName && <p className="mt-2 text-sm text-warn">Map at least a Name or Scryfall ID column.</p>}
    </div>
  );
}

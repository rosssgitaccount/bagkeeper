import type { ReactNode } from 'react';

export interface ChipOption {
  value: string;
  label: ReactNode;
  title?: string;
}

/** A row of toggle chips (multi-select). */
export function FilterChips({ label, options, selected, onChange }: { label: string; options: ChipOption[]; selected: string[]; onChange: (next: string[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = selected.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            className="chip"
            aria-pressed={on}
            title={o.title}
            onClick={() => onChange(on ? selected.filter((v) => v !== o.value) : [...selected, o.value])}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

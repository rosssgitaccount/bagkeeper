import { ALL_LANGUAGES, COMMON_LANGUAGES, RARE_LANGUAGES, languageName, languageShort } from '../lib/languages';

/** A small "JP" style tag. Renders nothing for English cards. */
export function LangMark({ language, className = '' }: { language: string; className?: string }) {
  if (!language || language === 'en') return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded bg-violet-600 px-1 py-px text-[10px] font-bold uppercase leading-tight tracking-wide text-white ${className}`}
      title={languageName(language)}
      aria-label={languageName(language)}
    >
      {languageShort(language)}
    </span>
  );
}

/** Buttons for the common languages (EN, JP, DE, …) plus a "More" list for rare ones. */
export function LanguageButtons({ value, onChange, disabled }: { value: string; onChange: (code: string) => void; disabled?: boolean }) {
  const rare = RARE_LANGUAGES.some((l) => l.code === value);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-12" role="radiogroup" aria-label="Language">
        {COMMON_LANGUAGES.map((l) => (
          <button
            key={l.code}
            type="button"
            role="radio"
            aria-checked={value === l.code}
            aria-label={l.name}
            title={l.name}
            disabled={disabled}
            className={`btn btn-sm px-1 ${value === l.code ? 'btn-primary' : ''}`}
            onClick={() => value !== l.code && onChange(l.code)}
          >
            {l.short}
          </button>
        ))}
        <select
          className={`select h-9 min-h-[36px] px-1 py-0 text-xs ${rare ? 'border-accent text-accent' : ''}`}
          aria-label="Other language"
          disabled={disabled}
          value={rare ? value : ''}
          onChange={(e) => e.target.value && onChange(e.target.value)}
        >
          <option value="">More…</option>
          {RARE_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <div className="text-xs text-muted">{languageName(value)}</div>
    </div>
  );
}

/** A plain dropdown of every language, by name. */
export function LanguageSelect({ value, onChange, className = 'select', disabled, id }: { value: string; onChange: (code: string) => void; className?: string; disabled?: boolean; id?: string }) {
  return (
    <select id={id} className={className} value={value} disabled={disabled} aria-label="Language" onChange={(e) => onChange(e.target.value)}>
      {ALL_LANGUAGES.map((l) => (
        <option key={l.code} value={l.code}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

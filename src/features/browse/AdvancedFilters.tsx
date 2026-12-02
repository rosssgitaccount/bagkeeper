import { useMemo, useState, type ReactNode } from 'react';
import { FilterChips } from '../../components/FilterChips';
import { ColorDot } from '../../components/ManaCost';
import { languageName } from '../../lib/languages';
import {
  CONDITIONS,
  FORMATS,
  PLACES,
  POPULAR_ART_TAGS,
  POPULAR_FUNCTION_TAGS,
  PRINTING_OPTIONS,
  type AdvancedFilters,
  type NumField,
  type NumOp,
} from '../../search/advanced';
import { searchNames, useKeywordList, useScryfallTagLists, useSubtypeList } from '../../search/tagList';
import { SUPERTYPES } from '../../search/advanced';

/** A collapsible group of filters; shows how many are in use while closed. */
export function FilterSection({ title, count, defaultOpen, children }: { title: string; count?: number; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details className="group rounded-lg border border-line" open={defaultOpen}>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 px-3 font-semibold">
        <span className="text-muted transition-transform group-open:rotate-90" aria-hidden>
          ›
        </span>
        <span className="flex-1">{title}</span>
        {!!count && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">{count} on</span>}
      </summary>
      <div className="flex flex-col gap-3 border-t border-line p-3">{children}</div>
    </details>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      {children}
      {hint && <span className="text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
}

const OPS: { value: NumOp; label: string }[] = [
  { value: '=', label: '=' },
  { value: '>=', label: '≥' },
  { value: '<=', label: '≤' },
];

function NumberInput({ label, field, onChange }: { label: string; field: NumField; onChange: (f: NumField) => void }) {
  return (
    <div className="flex flex-col gap-1 text-sm font-medium">
      <span>{label}</span>
      <div className="flex gap-1">
        <select className="select w-16 py-0" aria-label={`${label} comparison`} value={field.op} onChange={(e) => onChange({ ...field, op: e.target.value as NumOp })}>
          {OPS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <input className="input min-w-0 flex-1" inputMode="decimal" aria-label={label} placeholder="any" value={field.value} onChange={(e) => onChange({ ...field, value: e.target.value })} />
      </div>
    </div>
  );
}

/**
 * Pick names from a long list: chosen ones as removable chips, popular ones as one-tap suggestions,
 * and a search box over the whole list with tick boxes.
 */
export function NamePicker({
  label,
  selected,
  onChange,
  popular,
  all,
  loading,
  failed,
  prefix = '',
  searchLabel,
  allowCustom,
  popularLabel = 'Popular',
}: {
  label: string;
  selected: string[];
  onChange: (next: string[]) => void;
  popular: string[];
  all: string[] | null;
  loading?: boolean;
  failed?: boolean;
  prefix?: string;
  searchLabel: string;
  /** Lets you add a name the list doesn't have (typed exactly). */
  allowCustom?: boolean;
  popularLabel?: string;
}) {
  const [q, setQ] = useState('');
  const toggle = (name: string) => onChange(selected.includes(name) ? selected.filter((s) => s !== name) : [...selected, name]);
  const known = useMemo(() => (all ? new Set(all.map((a) => a.toLowerCase())) : null), [all]);
  const suggestions = popular.filter((p) => !selected.includes(p) && (!known || known.has(p.toLowerCase())));
  const matches = useMemo(() => (all ? searchNames(all, q) : []), [all, q]);
  const typed = q.trim().toLowerCase().replace(/\s+/g, '-');
  const canAddTyped = allowCustom && typed && !selected.includes(typed) && !matches.some((m) => m.toLowerCase() === typed);

  return (
    <div className="flex flex-col gap-2">
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label={`${label} chosen`}>
          {selected.map((s) => (
            <button key={s} type="button" className="chip border-accent/60 bg-accent/15 text-accent" onClick={() => toggle(s)} aria-label={`Remove ${prefix}${s}`}>
              {prefix}
              {s} <span aria-hidden>×</span>
            </button>
          ))}
        </div>
      )}
      <input className="input" type="search" placeholder={searchLabel} aria-label={searchLabel} value={q} onChange={(e) => setQ(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      {q.trim() ? (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-line">
          {loading && !all && <p className="p-3 text-sm text-muted">Loading the list…</p>}
          {failed && !all && <p className="p-3 text-sm text-muted">Couldn’t load the list (offline?). You can still add a name exactly as Scryfall spells it.</p>}
          {canAddTyped && (
            <button type="button" className="flex min-h-[40px] w-full items-center gap-2 border-b border-line/60 px-3 text-left text-sm" onClick={() => (toggle(typed), setQ(''))}>
              <span className="text-accent">+</span> Add “{prefix}
              {typed}”
            </button>
          )}
          {matches.map((m) => (
            <label key={m} className="flex min-h-[40px] cursor-pointer items-center gap-2 border-b border-line/60 px-3 text-sm last:border-0">
              <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--accent))]" checked={selected.includes(m)} onChange={() => toggle(m)} />
              <span className="flex-1">
                {prefix}
                {m}
              </span>
            </label>
          ))}
          {all && !matches.length && !canAddTyped && <p className="p-3 text-sm text-muted">No match.</p>}
        </div>
      ) : (
        suggestions.length > 0 && (
          <div>
            <div className="mb-1 text-xs text-muted">{popularLabel}</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Popular ${label}`}>
              {suggestions.map((p) => (
                <button key={p} type="button" className="chip" aria-pressed={false} onClick={() => toggle(p)}>
                  {prefix}
                  {p}
                </button>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** The Scryfall tags section: what a card does (function tags) and what its art shows (art tags). */
export function ScryfallTagFilters({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  const { lists, failed } = useScryfallTagLists(true);
  const total = adv.oracleTags.length + adv.artTags.length;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="section-title mb-1">What the card does</div>
        <NamePicker
          label="function tags"
          selected={adv.oracleTags}
          onChange={(v) => onChange({ ...adv, oracleTags: v })}
          popular={POPULAR_FUNCTION_TAGS}
          all={lists?.function ?? null}
          loading={!lists && !failed}
          failed={failed}
          searchLabel={`Search all ${lists ? lists.function.length.toLocaleString() + ' ' : ''}function tags (ramp, removal, tutor…)`}
          allowCustom
        />
      </div>
      <div>
        <div className="section-title mb-1">What the art shows</div>
        <NamePicker
          label="art tags"
          selected={adv.artTags}
          onChange={(v) => onChange({ ...adv, artTags: v })}
          popular={POPULAR_ART_TAGS}
          all={lists?.art ?? null}
          loading={!lists && !failed}
          failed={failed}
          searchLabel={`Search all ${lists ? lists.art.length.toLocaleString() + ' ' : ''}art tags (dragon, cat, moon…)`}
          allowCustom
        />
      </div>
      {total > 1 && (
        <label className="flex items-center gap-2 text-sm">
          Cards must have
          <select className="select py-0" value={adv.tagsMatch} onChange={(e) => onChange({ ...adv, tagsMatch: e.target.value as AdvancedFilters['tagsMatch'] })}>
            <option value="all">all of these tags</option>
            <option value="any">any of these tags</option>
          </select>
        </label>
      )}
      <p className="text-xs text-muted">
        Tags come from{' '}
        <a className="text-accent underline" href="https://tagger.scryfall.com/" target="_blank" rel="noreferrer">
          Scryfall Tagger
        </a>
        . Each one is looked up on Scryfall (needs a connection) and matched against your cards.
      </p>
    </div>
  );
}

const WUBRG = [
  { value: 'W', label: 'White' },
  { value: 'U', label: 'Blue' },
  { value: 'B', label: 'Black' },
  { value: 'R', label: 'Red' },
  { value: 'G', label: 'Green' },
];

export function ColorModeSelect({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      Match
      <select className="select py-0" value={adv.colorMode} onChange={(e) => onChange({ ...adv, colorMode: e.target.value as AdvancedFilters['colorMode'] })}>
        <option value="any">any of these colors</option>
        <option value="all">all of these colors (or more)</option>
        <option value="exact">exactly these colors</option>
        <option value="within">at most these colors</option>
      </select>
    </label>
  );
}

export function IdentityChips({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return (
    <FilterChips
      label="Commander color identity"
      options={[...WUBRG, { value: 'C', label: 'Colorless' }].map((c) => ({ value: c.value, label: <><ColorDot color={c.value} /> {c.label}</> }))}
      selected={adv.identity}
      onChange={(v) => onChange({ ...adv, identity: v })}
    />
  );
}

/** Name, rules text and type line. */
export function CardTextFields({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Card name">
        <input className="input" placeholder="any words in the name" value={adv.name} onChange={(e) => onChange({ ...adv, name: e.target.value })} />
      </Field>
      <Field label="Rules text">
        <input className="input" placeholder='e.g. draw a card, "~ deals"' value={adv.text} onChange={(e) => onChange({ ...adv, text: e.target.value })} />
      </Field>
      <Field label="Type line" hint="Each word must appear; -word to leave out">
        <input className="input" placeholder="e.g. legendary dragon" value={adv.typeLine} onChange={(e) => onChange({ ...adv, typeLine: e.target.value })} />
      </Field>
    </div>
  );
}

/** Supertypes as chips, subtypes from Scryfall's full list (your most common ones suggested). */
export function TypeLineFilters({ adv, onChange, popularSubtypes }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void; popularSubtypes: string[] }) {
  const list = useSubtypeList(true);
  return (
    <>
      <div>
        <div className="section-title mb-1.5">Supertype</div>
        <FilterChips label="Supertype" options={SUPERTYPES.map((st) => ({ value: st, label: st }))} selected={adv.supertypes} onChange={(v) => onChange({ ...adv, supertypes: v })} />
      </div>
      <div>
        <div className="section-title mb-1.5">Subtype (creature types, land types, Equipment, Aura, …)</div>
        <NamePicker
          label="subtypes"
          selected={adv.subtypes}
          onChange={(v) => onChange({ ...adv, subtypes: v })}
          popular={popularSubtypes}
          popularLabel="Most common in your collection"
          all={list}
          loading={!list}
          searchLabel={`Search all ${list ? list.length.toLocaleString() + ' ' : ''}subtypes (Elf, Dragon, Equipment…)`}
        />
        {adv.subtypes.length > 1 && (
          <label className="mt-2 flex items-center gap-2 text-sm">
            Cards must be
            <select className="select py-0" value={adv.subtypesMatch} onChange={(e) => onChange({ ...adv, subtypesMatch: e.target.value as AdvancedFilters['subtypesMatch'] })}>
              <option value="any">any of these subtypes</option>
              <option value="all">all of these subtypes</option>
            </select>
          </label>
        )}
      </div>
    </>
  );
}

export function StatsFields({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <NumberInput label="Mana value" field={adv.mv} onChange={(mv) => onChange({ ...adv, mv })} />
      <NumberInput label="Power" field={adv.power} onChange={(power) => onChange({ ...adv, power })} />
      <NumberInput label="Toughness" field={adv.toughness} onChange={(toughness) => onChange({ ...adv, toughness })} />
    </div>
  );
}

export function KeywordFilters({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  const list = useKeywordList(true);
  return (
    <NamePicker
      label="keywords"
      selected={adv.keywords}
      onChange={(v) => onChange({ ...adv, keywords: v })}
      popular={['Flying', 'Trample', 'Haste', 'Deathtouch', 'Lifelink', 'Vigilance', 'Flash', 'Ward', 'Hexproof', 'Menace', 'Scry', 'Cycling']}
      all={list}
      loading={!list}
      searchLabel="Search keywords (flying, ward, cascade…)"
    />
  );
}

export function FormatChips({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return <FilterChips label="Legal in" options={FORMATS} selected={adv.formats} onChange={(v) => onChange({ ...adv, formats: v })} />;
}

export function PrintingChips({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return <FilterChips label="Printing" options={PRINTING_OPTIONS} selected={adv.printing} onChange={(v) => onChange({ ...adv, printing: v })} />;
}

export function ArtFields({ adv, onChange }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Artist">
        <input className="input" placeholder="e.g. Rebecca Guay" value={adv.artist} onChange={(e) => onChange({ ...adv, artist: e.target.value })} />
      </Field>
      <Field label="Flavor text">
        <input className="input" placeholder="words in the flavor text" value={adv.flavor} onChange={(e) => onChange({ ...adv, flavor: e.target.value })} />
      </Field>
    </div>
  );
}

/** Your copies: where they are, language, condition, price range. */
export function CopyFields({ adv, onChange, languages }: { adv: AdvancedFilters; onChange: (a: AdvancedFilters) => void; languages: string[] }) {
  return (
    <>
      <div>
        <div className="section-title mb-1.5">Where</div>
        <FilterChips label="Where" options={PLACES} selected={adv.places} onChange={(v) => onChange({ ...adv, places: v })} />
      </div>
      {languages.length > 1 && (
        <div>
          <div className="section-title mb-1.5">Language</div>
          <FilterChips label="Language" options={languages.map((l) => ({ value: l, label: languageName(l) }))} selected={adv.languages} onChange={(v) => onChange({ ...adv, languages: v })} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Condition">
          <select className="select" value={adv.condition} onChange={(e) => onChange({ ...adv, condition: e.target.value })}>
            {CONDITIONS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Price at least ($)">
          <input className="input" inputMode="decimal" placeholder="any" value={adv.priceMin} onChange={(e) => onChange({ ...adv, priceMin: e.target.value })} />
        </Field>
        <Field label="Price at most ($)">
          <input className="input" inputMode="decimal" placeholder="any" value={adv.priceMax} onChange={(e) => onChange({ ...adv, priceMax: e.target.value })} />
        </Field>
      </div>
    </>
  );
}

import { useMemo } from 'react';
import { Spinner } from '../../components/FillBar';
import { parseQuery, scryTerms } from '../../search/query';
import { useScryfallTerms, type ScryTermResult } from '../../search/scryfallTerms';

/** The Scryfall-only terms in a query (otag:, art:, …) and their lookups. */
export function useQueryScryfall(query: string): { terms: string[]; results: Map<string, ScryTermResult>; loading: boolean; failed: boolean } {
  const terms = useMemo(() => scryTerms(parseQuery(query).ast), [query]);
  const results = useScryfallTerms(terms);
  // Still asking Scryfall (or about to): an empty result doesn't mean nothing matches yet.
  const loading = terms.some((t) => results.get(t)?.status !== 'done' && results.get(t)?.status !== 'error');
  const failed = terms.some((t) => results.get(t)?.status === 'error');
  return { terms, results, loading, failed };
}

/** What to show instead of "no cards" while Scryfall is still being asked, or when it couldn't be. */
export function ScryfallEmpty({ loading, failed, children }: { loading: boolean; failed: boolean; children: React.ReactNode }) {
  if (loading)
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted" role="status">
        <Spinner className="h-4 w-4" /> Looking it up on Scryfall…
      </div>
    );
  if (failed)
    return (
      <div className="py-10 text-center text-sm text-muted" role="status">
        Couldn't check with Scryfall, so this may be missing cards. Try again in a minute.
      </div>
    );
  return <>{children}</>;
}

/** One line per Scryfall term: looking it up, how many cards Scryfall found, or its error. */
export function ScryfallStatus({ query, terms, results }: { query: string; terms: string[]; results: Map<string, ScryTermResult> }) {
  if (!terms.length) return null;
  return (
    <div className="mt-2 flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs" role="status">
      {terms.map((t) => {
        const r = results.get(t);
        return (
          <div key={t} className="flex flex-wrap items-center gap-1.5">
            <code className="rounded bg-raised px-1 font-mono text-[11px]">{t}</code>
            {!r || r.status === 'loading' ? (
              <span className="flex items-center gap-1 text-muted">
                <Spinner className="h-3 w-3" /> looking it up on Scryfall…
              </span>
            ) : r.status === 'error' ? (
              <span className="text-danger">Scryfall: {r.error}</span>
            ) : (
              <span className="text-muted">
                {r.count.toLocaleString()}
                {r.truncated ? '+' : ''} {r.level === 'printing' ? 'printings' : 'cards'} on Scryfall
                {r.truncated ? ' (only the first ones are checked; narrow it down for the rest)' : ''}
              </span>
            )}
          </div>
        );
      })}
      <a className="mt-0.5 w-fit text-accent underline" href={`https://scryfall.com/search?q=${encodeURIComponent(query)}`} target="_blank" rel="noreferrer">
        Open this search on Scryfall
      </a>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { fetchShare, ShareSetupNeeded } from '../../share/api';
import { scryfallImage, type ShareCard, type ShareData } from '../../share/snapshot';
import { languageShort } from '../../lib/languages';
import { normalizeName } from '../../lib/text';
import { plural } from '../../lib/format';

const COLORS: [string, string][] = [
  ['W', 'White'],
  ['U', 'Blue'],
  ['B', 'Black'],
  ['R', 'Red'],
  ['G', 'Green'],
  ['M', 'Multicolor'],
  ['C', 'Colorless'],
];

function money(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function scryfallPage(c: ShareCard): string {
  return c.s && c.c ? `https://scryfall.com/card/${encodeURIComponent(c.s)}/${encodeURIComponent(c.c)}` : `https://scryfall.com/search?q=${encodeURIComponent(`!"${c.n}"`)}`;
}

function CardPic({ c, quantity, dim }: { c: ShareCard; quantity: number; dim?: boolean }) {
  return (
    <a href={scryfallPage(c)} target="_blank" rel="noreferrer" className={`relative block overflow-hidden rounded-[4.75%] bg-raised ${dim ? 'opacity-30' : ''}`} title={`${c.n} · ${c.s.toUpperCase()} #${c.c}${c.p != null ? ` · ${money(c.p)}` : ''}`}>
      <img src={scryfallImage(c.id)} alt={c.n} loading="lazy" className="aspect-[488/680] w-full object-cover" />
      <span className="absolute left-1 top-1 flex gap-0.5">
        {c.f && <span className="rounded bg-gradient-to-r from-amber-300 via-pink-300 to-sky-300 px-1 text-[10px] font-bold uppercase text-black">{c.f === 'etched' ? 'Etched' : 'Foil'}</span>}
        {c.l && <span className="rounded bg-violet-600 px-1 text-[10px] font-bold uppercase text-white">{languageShort(c.l)}</span>}
      </span>
      {quantity > 1 && <span className="absolute right-1 top-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{quantity}</span>}
    </a>
  );
}

function colorKey(c: ShareCard): string {
  if (!c.k) return 'C';
  return c.k.length > 1 ? 'M' : c.k;
}

/** Binder pages rebuilt from the saved pockets. */
function BinderView({ data, query }: { data: ShareData; query: string }) {
  const b = data.binder!;
  const per = Math.max(1, b.cols * b.rows);
  const bySlot = useMemo(() => {
    const m = new Map<number, ShareCard>();
    for (const c of data.cards) for (const s of c.slots ?? []) m.set(s, c);
    return m;
  }, [data]);
  const last = [...bySlot.keys()].reduce((m, s) => Math.max(m, s), -1);
  const pageCount = Math.max(1, b.type === 'fixed' && b.sheets ? b.sheets * 2 : 0, Math.ceil((last + 1) / per));
  const [page, setPage] = useState(1);
  const pagesWithMatch = useMemo(() => {
    if (!query) return [];
    const out = new Set<number>();
    for (const [s, c] of bySlot) if (normalizeName(c.n).includes(query)) out.add(Math.floor(s / per) + 1);
    return [...out].sort((x, y) => x - y);
  }, [bySlot, query, per]);
  useEffect(() => {
    if (pagesWithMatch.length && !pagesWithMatch.includes(page)) setPage(pagesWithMatch[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagesWithMatch]);
  const pocketsOf = (p: number) => Array.from({ length: per }, (_, k) => bySlot.get((p - 1) * per + k));
  const sections = (p: number) => [...new Set(pocketsOf(p).filter(Boolean).map((c) => c!.sec).filter(Boolean))];
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className="icon-btn border border-line" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          <Icon name="back" />
        </button>
        <select className="select h-11" aria-label="Go to page" value={page} onChange={(e) => setPage(Number(e.target.value))}>
          {Array.from({ length: pageCount }, (_, k) => (
            <option key={k} value={k + 1}>
              Page {k + 1}
              {sections(k + 1).length ? ` · ${sections(k + 1).join(', ')}` : ''}
            </option>
          ))}
        </select>
        <button className="icon-btn border border-line" aria-label="Next page" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
          <Icon name="next" />
        </button>
        {query && <span className="text-sm text-muted">{pagesWithMatch.length ? `On page ${pagesWithMatch.join(', ')}` : 'Not in this binder'}</span>}
      </div>
      <div className="mx-auto grid gap-1.5 rounded-xl border border-line bg-raised/60 p-2" style={{ gridTemplateColumns: `repeat(${b.cols}, minmax(0, 1fr))`, maxWidth: `${Math.max(b.cols, 2) * 16}rem` }}>
        {pocketsOf(page).map((c, k) =>
          c ? (
            <CardPic key={k} c={c} quantity={b.stack ? c.q : 1} dim={Boolean(query) && !normalizeName(c.n).includes(query)} />
          ) : (
            <div key={k} className="aspect-[488/680] rounded-[4.75%] border border-dashed border-line/80 bg-surface/40" aria-label="Empty pocket" />
          ),
        )}
      </div>
    </div>
  );
}

export default function SharedView() {
  const { token = '' } = useParams();
  const [state, setState] = useState<{ data?: ShareData; updatedAt?: string; error?: string; loading: boolean }>({ loading: true });
  const [query, setQuery] = useState('');
  const [colors, setColors] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<'name' | 'price' | 'set'>('name');
  const [view, setView] = useState<'pages' | 'all'>('pages');

  useEffect(() => {
    let alive = true;
    fetchShare(token)
      .then((r) => alive && setState(r ? { data: r.data, updatedAt: r.updatedAt, loading: false } : { error: 'This link doesn’t work any more. The owner may have stopped sharing it.', loading: false }))
      .catch((e) => alive && setState({ error: e instanceof ShareSetupNeeded ? 'Sharing isn’t set up on this app yet.' : `Couldn’t load it: ${(e as Error).message}`, loading: false }));
    return () => {
      alive = false;
    };
  }, [token]);

  const data = state.data;
  const q = normalizeName(query);
  const cards = useMemo(() => {
    if (!data) return [];
    const list = data.cards.filter((c) => (!q || normalizeName(c.n).includes(q)) && (!colors.size || colors.has(colorKey(c))));
    const by = {
      name: (a: ShareCard, b: ShareCard) => a.n.localeCompare(b.n),
      price: (a: ShareCard, b: ShareCard) => (b.p ?? 0) - (a.p ?? 0) || a.n.localeCompare(b.n),
      set: (a: ShareCard, b: ShareCard) => a.s.localeCompare(b.s) || a.c.localeCompare(b.c, undefined, { numeric: true }),
    }[sort];
    return [...list].sort(by);
  }, [data, q, colors, sort]);

  if (state.loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-bg">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-10 w-10" />
        <p className="max-w-sm text-sm text-muted">{state.error}</p>
      </div>
    );
  }

  const total = data.cards.reduce((s, c) => s + c.q, 0);
  const value = data.cards.reduce((s, c) => s + (c.p ?? 0) * c.q, 0);
  const hasPrices = data.cards.some((c) => c.p != null);
  const isBinder = data.kind === 'binder' && data.binder;

  return (
    <div className="min-h-[100dvh] bg-bg">
      <div className="mx-auto max-w-6xl px-4 py-4">
        <header className="mb-4 flex items-start gap-3">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="mt-1 h-8 w-8" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold">{data.title}</h1>
            <p className="text-sm text-muted">
              {isBinder ? 'Binder' : 'Collection'} · {plural(total, 'card')}{hasPrices ? ` · about ${money(value)}` : ''} · updated {state.updatedAt ? new Date(state.updatedAt).toLocaleDateString() : ''}
            </p>
            {data.note && <p className="mt-1 whitespace-pre-line text-sm">{data.note}</p>}
          </div>
        </header>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input className="input min-w-[10rem] flex-1" placeholder="Find a card" aria-label="Find a card" value={query} onChange={(e) => setQuery(e.target.value)} />
          {isBinder && (
            <div className="flex gap-1" role="tablist">
              <button role="tab" aria-selected={view === 'pages'} className={`btn btn-sm ${view === 'pages' ? 'btn-primary' : ''}`} onClick={() => setView('pages')}>
                Pages
              </button>
              <button role="tab" aria-selected={view === 'all'} className={`btn btn-sm ${view === 'all' ? 'btn-primary' : ''}`} onClick={() => setView('all')}>
                All cards
              </button>
            </div>
          )}
        </div>

        {isBinder && view === 'pages' ? (
          <BinderView data={data} query={q} />
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {COLORS.map(([k, label]) => (
                <button
                  key={k}
                  className="chip"
                  aria-pressed={colors.has(k)}
                  onClick={() =>
                    setColors((s) => {
                      const n = new Set(s);
                      if (n.has(k)) n.delete(k);
                      else n.add(k);
                      return n;
                    })
                  }
                >
                  {label}
                </button>
              ))}
              <span className="flex-1" />
              <select className="select" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                <option value="name">Name</option>
                {hasPrices && <option value="price">Price (highest first)</option>}
                <option value="set">Set</option>
              </select>
            </div>
            <p className="mb-2 text-xs text-muted">
              {cards.length.toLocaleString()} of {data.cards.length.toLocaleString()} printings
            </p>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {cards.slice(0, 600).map((c) => (
                <li key={`${c.id}|${c.f ?? ''}|${c.l ?? ''}`}>
                  <CardPic c={c} quantity={c.q} />
                  <div className="mt-0.5 truncate text-xs">
                    <span className="uppercase text-muted">{c.s}</span>
                    {c.p != null && <span className="float-right tabular-nums">{money(c.p)}</span>}
                  </div>
                </li>
              ))}
            </ul>
            {cards.length > 600 && <p className="mt-3 text-center text-sm text-muted">Showing the first 600. Search or filter to find others.</p>}
          </>
        )}
        <p className="mt-6 text-center text-xs text-muted">Shared with Bagkeeper. Prices are TCGplayer market prices via Scryfall at the time it was shared.</p>
      </div>
    </div>
  );
}

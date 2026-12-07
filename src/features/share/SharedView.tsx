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

function CardPic({ c, quantity, dim, onOpen }: { c: ShareCard; quantity: number; dim?: boolean; onOpen?: () => void }) {
  return (
    <a
      href={scryfallPage(c)}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        // Opens the card big (with the next and previous ones); the link still works with a modifier key.
        if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onOpen();
      }}
      className={`relative block overflow-hidden rounded-[4.75%] bg-raised ${dim ? 'opacity-30' : ''}`} title={`${c.n} · ${c.s.toUpperCase()} #${c.c}${c.p != null ? ` · ${money(c.p)}` : ''}`}>
      <img src={scryfallImage(c.id)} alt={c.n} loading="lazy" className="aspect-[488/680] w-full object-cover" />
      <span className="absolute left-1 top-1 flex gap-0.5">
        {c.f && <span className="rounded bg-gradient-to-r from-amber-300 via-pink-300 to-sky-300 px-1 text-[10px] font-bold uppercase text-black">{c.f === 'etched' ? 'Etched' : 'Foil'}</span>}
        {c.l && <span className="rounded bg-violet-600 px-1 text-[10px] font-bold uppercase text-white">{languageShort(c.l)}</span>}
      </span>
      {quantity > 1 && <span className="absolute right-1 top-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{quantity}</span>}
    </a>
  );
}

/** One card big, with the card before and after it (buttons, ← →, or a swipe). */
function CardViewer({ list, index, onIndex, onClose }: { list: { c: ShareCard; quantity: number; where?: string }[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const cur = list[index];
  const [touchX, setTouchX] = useState<number | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && index < list.length - 1) onIndex(index + 1);
      else if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [index, list.length, onIndex, onClose]);
  if (!cur) return null;
  const { c, quantity, where } = cur;
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={c.n}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onTouchStart={(e) => setTouchX(e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX == null) return;
        const dx = e.changedTouches[0].clientX - touchX;
        setTouchX(null);
        if (dx < -50 && index < list.length - 1) onIndex(index + 1);
        else if (dx > 50 && index > 0) onIndex(index - 1);
      }}
    >
      <button className="icon-btn absolute right-3 top-3 text-white" aria-label="Close" onClick={onClose}>
        <Icon name="close" />
      </button>
      <img key={c.id} src={scryfallImage(c.id)} alt={c.n} className="max-h-[70dvh] w-auto max-w-full rounded-[4.75%] shadow-2xl" />
      <div className="text-center text-sm text-white">
        <div className="font-semibold">
          {c.n}
          {quantity > 1 ? ` ×${quantity}` : ''}
        </div>
        <div className="text-white/70">
          {c.s.toUpperCase()} #{c.c}
          {c.f ? ` · ${c.f === 'etched' ? 'Etched' : 'Foil'}` : ''}
          {c.l ? ` · ${languageShort(c.l)}` : ''}
          {c.p != null ? ` · ${money(c.p)}` : ''}
          {where ? ` · ${where}` : ''}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn btn-sm" disabled={index <= 0} onClick={() => onIndex(index - 1)} aria-label="Previous card">
          <Icon name="back" size={16} />
        </button>
        <span className="min-w-[4rem] text-center text-xs tabular-nums text-white/70">
          {index + 1} / {list.length}
        </span>
        <button className="btn btn-sm" disabled={index >= list.length - 1} onClick={() => onIndex(index + 1)} aria-label="Next card">
          <Icon name="next" size={16} />
        </button>
        <a className="btn btn-sm" href={scryfallPage(c)} target="_blank" rel="noreferrer">
          On Scryfall
        </a>
      </div>
    </div>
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
  // The card viewer steps through every pocket in binder order, turning the page as it goes.
  const ordered = useMemo(() => [...bySlot].sort((x, y) => x[0] - y[0]).map(([slot, c]) => ({ slot, c, quantity: b.stack ? c.q : 1, where: `page ${Math.floor(slot / per) + 1}` })), [bySlot, b.stack, per]);
  const [viewing, setViewing] = useState<number | null>(null);
  const view = (i: number) => {
    setViewing(i);
    const s = ordered[i]?.slot;
    if (s !== undefined) setPage(Math.floor(s / per) + 1);
  };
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
            <CardPic key={k} c={c} quantity={b.stack ? c.q : 1} dim={Boolean(query) && !normalizeName(c.n).includes(query)} onOpen={() => view(ordered.findIndex((o) => o.slot === (page - 1) * per + k))} />
          ) : (
            <div key={k} className="aspect-[488/680] rounded-[4.75%] border border-dashed border-line/80 bg-surface/40" aria-label="Empty pocket" />
          ),
        )}
      </div>
      {viewing !== null && <CardViewer list={ordered} index={viewing} onIndex={view} onClose={() => setViewing(null)} />}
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
  const [viewing, setViewing] = useState<number | null>(null);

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
                  <CardPic c={c} quantity={c.q} onOpen={() => setViewing(cards.indexOf(c))} />
                  <div className="mt-0.5 truncate text-xs">
                    <span className="uppercase text-muted">{c.s}</span>
                    {c.p != null && <span className="float-right tabular-nums">{money(c.p)}</span>}
                  </div>
                </li>
              ))}
            </ul>
            {cards.length > 600 && <p className="mt-3 text-center text-sm text-muted">Showing the first 600. Search or filter to find others.</p>}
            {viewing !== null && <CardViewer list={cards.slice(0, 600).map((c) => ({ c, quantity: c.q }))} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />}
          </>
        )}
        <p className="mt-6 text-center text-xs text-muted">Shared with Bagkeeper. Prices are TCGplayer market prices via Scryfall at the time it was shared.</p>
      </div>
    </div>
  );
}

import { useDeferredValue, useMemo, useState } from 'react';
import { ScryfallStatus, useQueryScryfall } from '../search/ScryfallStatus';
import { sharedLanguage } from '../../lib/languages';
import { Link } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { EMPTY_FILTERS, FINISHES, type BrowseFilters, type SavedView, type SortKey } from '../../db/types';
import { defaultDir, PRICE_BANDS, search, TYPE_FILTERS, type ResultGroup } from '../../search/engine';
import { FilterChips } from '../../components/FilterChips';
import { ColorDot } from '../../components/ManaCost';
import { VirtualGrid, VirtualList } from '../../components/VirtualList';
import { CardImage } from '../../components/CardImage';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { Carousel } from '../../components/Carousel';
import { FlipSlide, ResultRow, flattenItems } from '../search/ResultViews';
import { SortControl } from '../search/SearchScreen';
import { EmptyState, PageHeader } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { Dialog } from '../../components/Dialog';
import { updateSettings } from '../../db/repo';
import { uuid } from '../../lib/ids';
import { FINISH_LABEL } from '../../lib/format';
import { useToast } from '../../components/Toast';

const COLORS = [
  { value: 'W', label: 'White' },
  { value: 'U', label: 'Blue' },
  { value: 'B', label: 'Black' },
  { value: 'R', label: 'Red' },
  { value: 'G', label: 'Green' },
  { value: 'C', label: 'Colorless' },
  { value: 'M', label: 'Multicolor' },
];
const RARITIES = ['common', 'uncommon', 'rare', 'mythic'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function GridTile({ group }: { group: ResultGroup }) {
  const first = group.items[0];
  return (
    <Link to={group.card ? `/card/${group.card.id}` : '#'} className="block">
      <div className="relative">
        <CardImage card={group.card} name={group.name} lang={sharedLanguage(group.items.filter((i) => i.entry.scryfallId === group.card?.id))} />
        <span className="absolute right-1 top-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-bold text-white">×{group.total}</span>
        {new Set(group.items.map((i) => i.entry.scryfallId)).size > 1 && (
          <span className="absolute bottom-1 left-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">{new Set(group.items.map((i) => i.entry.scryfallId)).size} printings</span>
        )}
      </div>
      <div className="mt-1 flex items-center gap-1 overflow-hidden">
        {first.entry.locationType === 'bag' ? <BagLabel label={first.locationLabel} size="sm" /> : <LocationChip label={first.locationLabel} />}
        {group.items.length > 1 && <span className="text-xs text-muted">+{group.items.length - 1}</span>}
      </div>
    </Link>
  );
}

export default function BrowseScreen() {
  const { index, entries, settings } = useCollection();
  const [filters, setFilters] = useSessionState<BrowseFilters>('browse.filters', EMPTY_FILTERS);
  const [query, setQuery] = useSessionState('browse.q', '');
  const [sort, setSort] = useSessionState<SortKey>('browse.sort', 'name');
  const [dir, setDir] = useSessionState<'asc' | 'desc'>('browse.dir', 'asc');
  const [view, setView] = useSessionState<'grid' | 'list'>('browse.view', 'grid');
  const [showFilters, setShowFilters] = useSessionState('browse.showFilters', typeof window !== 'undefined' && window.innerWidth >= 900);
  const [setFilter, setSetFilter] = useState('');
  const [flipAt, setFlipAt] = useState<number | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const toast = useToast();
  const dq = useDeferredValue(query);
  const df = useDeferredValue(filters);

  const scry = useQueryScryfall(dq);
  const result = useMemo(() => search(index, dq, df, sort, dir, scry.results), [index, dq, df, sort, dir, scry.results]);
  const flipItems = useMemo(() => (flipAt !== null ? flattenItems(result.groups) : []), [flipAt, result.groups]);

  const { sets, tags } = useMemo(() => {
    const sets = new Map<string, string>();
    const tags = new Set<string>();
    for (const item of index.items) {
      if (item.card) sets.set(item.card.set, item.card.set_name);
      item.entry.tags.forEach((t) => tags.add(t));
    }
    return { sets: [...sets.entries()].sort((a, b) => a[1].localeCompare(b[1])), tags: [...tags].sort() };
  }, [index]);

  const set = <K extends keyof BrowseFilters>(k: K, v: BrowseFilters[K]) => setFilters({ ...filters, [k]: v });
  const activeCount = Object.values(filters).reduce((s, v) => s + (v as string[]).length, 0) + (query.trim() ? 1 : 0);

  const applyView = (v: SavedView) => {
    setFilters({ ...EMPTY_FILTERS, ...v.filters });
    setQuery(v.query);
    setSort(v.sort);
    setDir(defaultDir(v.sort));
  };
  const saveView = async () => {
    const v: SavedView = { id: uuid(), name: viewName.trim(), query, filters, sort };
    await updateSettings({ savedViews: [...settings.savedViews, v] });
    toast.show({ message: `Saved view “${v.name}”`, tone: 'success' });
    setViewName('');
    setSaveOpen(false);
  };
  const deleteView = async (id: string) => updateSettings({ savedViews: settings.savedViews.filter((v) => v.id !== id) });

  if (!entries.length)
    return (
      <div>
        <PageHeader title="Browse" />
        <EmptyState icon="grid" title="Nothing to browse yet" action={<Link className="btn btn-primary" to="/import">Import cards</Link>}>
          Once you import cards you can filter by color, type, set, rarity, tags and value here.
        </EmptyState>
      </div>
    );

  return (
    <div>
      <PageHeader title="Browse">
        <button className="btn btn-sm" onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
          <Icon name="filter" size={16} /> Filters{activeCount ? ` (${activeCount})` : ''}
        </button>
      </PageHeader>

      {settings.savedViews.length > 0 && (
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1" aria-label="Saved views">
          {settings.savedViews.map((v) => (
            <span key={v.id} className="chip shrink-0 pr-1">
              <button className="min-h-[36px]" onClick={() => applyView(v)}>
                {v.name}
              </button>
              <button className="ml-1 h-7 w-7 rounded-full text-muted hover:bg-line" aria-label={`Delete saved view ${v.name}`} onClick={() => deleteView(v.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {showFilters && (
        <div className="card mb-3 flex flex-col gap-3 p-3">
          <input className="input" type="search" placeholder="Refine with search syntax, e.g. cmc<=3 o:draw otag:ramp" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Refine with a query" />
          {scry.terms.length > 0 && <ScryfallStatus query={dq} terms={scry.terms} results={scry.results} />}
          <div>
            <div className="section-title mb-1.5">Color</div>
            <FilterChips
              label="Color"
              options={COLORS.map((c) => ({ value: c.value, label: <><ColorDot color={c.value} /> {c.label}</> }))}
              selected={filters.colors}
              onChange={(v) => set('colors', v)}
            />
          </div>
          <div>
            <div className="section-title mb-1.5">Type</div>
            <FilterChips label="Type" options={TYPE_FILTERS.map((t) => ({ value: t, label: cap(t) }))} selected={filters.types} onChange={(v) => set('types', v)} />
          </div>
          <div>
            <div className="section-title mb-1.5">Rarity</div>
            <FilterChips label="Rarity" options={RARITIES.map((r) => ({ value: r, label: cap(r) }))} selected={filters.rarities} onChange={(v) => set('rarities', v)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="section-title mb-1.5">Finish</div>
              <FilterChips label="Finish" options={FINISHES.map((f) => ({ value: f, label: FINISH_LABEL[f] }))} selected={filters.finishes} onChange={(v) => set('finishes', v as BrowseFilters['finishes'])} />
            </div>
            <div>
              <div className="section-title mb-1.5">Price</div>
              <FilterChips label="Price" options={PRICE_BANDS.map((b) => ({ value: b.id, label: b.label }))} selected={filters.priceBands} onChange={(v) => set('priceBands', v)} />
            </div>
          </div>
          {tags.length > 0 && (
            <div>
              <div className="section-title mb-1.5">Tags</div>
              <FilterChips label="Tags" options={tags.map((t) => ({ value: t, label: `#${t}` }))} selected={filters.tags} onChange={(v) => set('tags', v)} />
            </div>
          )}
          <div>
            <div className="section-title mb-1.5">Set ({filters.sets.length ? `${filters.sets.length} selected` : 'any'})</div>
            <input className="input mb-2" placeholder="Search sets" value={setFilter} onChange={(e) => setSetFilter(e.target.value)} aria-label="Search sets" />
            <div className="max-h-40 overflow-y-auto rounded-lg border border-line">
              {sets
                .filter(([code, name]) => !setFilter || name.toLowerCase().includes(setFilter.toLowerCase()) || code.includes(setFilter.toLowerCase()))
                .map(([code, name]) => (
                  <label key={code} className="flex min-h-[40px] cursor-pointer items-center gap-2 border-b border-line/60 px-3 text-sm last:border-0">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[rgb(var(--accent))]"
                      checked={filters.sets.includes(code)}
                      onChange={() => set('sets', filters.sets.includes(code) ? filters.sets.filter((s) => s !== code) : [...filters.sets, code])}
                    />
                    <span className="flex-1">{name}</span>
                    <span className="font-mono text-xs uppercase text-muted">{code}</span>
                  </label>
                ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-sm" onClick={() => (setFilters(EMPTY_FILTERS), setQuery(''))} disabled={!activeCount}>
              Clear filters
            </button>
            <button className="btn btn-sm" onClick={() => setSaveOpen(true)} disabled={!activeCount}>
              Save as view…
            </button>
          </div>
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="min-w-[8rem] flex-1 text-xs text-muted">
          {result.groups.length} cards · {result.groups.reduce((s, g) => s + g.total, 0)} copies
        </span>
        <SortControl sort={sort} dir={dir} onSort={(s) => (setSort(s), setDir(defaultDir(s)))} onDir={setDir} />
        <button className="icon-btn" aria-label={view === 'grid' ? 'Show as list' : 'Show as grid'} onClick={() => setView(view === 'grid' ? 'list' : 'grid')}>
          <Icon name={view === 'grid' ? 'list' : 'grid'} />
        </button>
        <button className="btn btn-sm btn-primary" disabled={!result.groups.length} onClick={() => setFlipAt(0)}>
          <Icon name="layers" size={16} /> Flip
        </button>
      </div>

      {result.groups.length === 0 ? (
        <EmptyState icon="filter" title="No cards match these filters" />
      ) : view === 'grid' ? (
        <VirtualGrid items={result.groups} minColumnWidth={104} rowHeightRatio={680 / 488 + 0.28} getKey={(g) => g.key} renderItem={(g) => <GridTile group={g} />} />
      ) : (
        <VirtualList items={result.groups} estimateSize={110} getKey={(g) => g.key} renderItem={(g) => <ResultRow group={g} />} />
      )}

      <Dialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Save view"
        footer={
          <button className="btn btn-primary" disabled={!viewName.trim()} onClick={saveView}>
            Save
          </button>
        }
      >
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input className="input" placeholder="e.g. Red instants" value={viewName} onChange={(e) => setViewName(e.target.value)} />
        </label>
      </Dialog>

      {flipAt !== null && (
        <Carousel items={flipItems} startIndex={flipAt} onClose={() => setFlipAt(null)} getKey={(i) => i.entry.id} title="Browse" renderSlide={(item) => <FlipSlide item={item} />} />
      )}
    </div>
  );
}

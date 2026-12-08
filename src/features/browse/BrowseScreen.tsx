import { useDeferredValue, useMemo, useState } from 'react';
import { ScryfallEmpty, ScryfallStatus, useQueryScryfall } from '../search/ScryfallStatus';
import { useSwipeList } from '../../components/CardSwipe';
import { CardSizeControl, useCardSize } from '../../components/CardSize';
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
import { FINISH_LABEL, plural } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { advancedCount, advancedQuery, combineQuery, EMPTY_ADVANCED, type AdvancedFilters } from '../../search/advanced';
import { subtypesOf } from '../../search/advanced';
import { SearchScopeButton, useScopedIndex } from '../search/SearchScope';
import { TypeLineFilters, ArtFields, CardTextFields, ColorModeSelect, CopyFields, FilterSection, FormatChips, IdentityChips, KeywordFilters, PrintingChips, ScryfallTagFilters, StatsFields } from './AdvancedFilters';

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
  const scope = useScopedIndex();
  const [filters, setFilters] = useSessionState<BrowseFilters>('browse.filters', EMPTY_FILTERS);
  const [query, setQuery] = useSessionState('browse.q', '');
  const [advStored, setAdv] = useSessionState<AdvancedFilters>('browse.adv', EMPTY_ADVANCED);
  const adv = useMemo(() => ({ ...EMPTY_ADVANCED, ...advStored }), [advStored]);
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
  const dadv = useDeferredValue(adv);
  // The advanced fields become search syntax next to what's typed (one matcher, one Scryfall lookup).
  const { fullQuery, chipFilters, advText } = useMemo(() => {
    const a = advancedQuery(dadv, df);
    return { fullQuery: combineQuery(dq, a.query), chipFilters: a.filters, advText: a.query };
  }, [dadv, df, dq]);

  const scry = useQueryScryfall(fullQuery);
  const result = useMemo(() => search(scope.index, fullQuery, chipFilters, sort, dir, scry.results), [scope.index, fullQuery, chipFilters, sort, dir, scry.results]);
  const flipItems = useMemo(() => (flipAt !== null ? flattenItems(result.groups) : []), [flipAt, result.groups]);
  const { px } = useCardSize();
  // Tapping a card on a phone swipes through the results: the grid one per card, the list one per printing.
  const swipeGrid = useMemo(() => result.groups.filter((g) => g.card).map((g) => ({ id: g.card!.id, card: g.card, name: g.name })), [result.groups]);
  const swipeList = useMemo(() => {
    const seen = new Set<string>();
    return flattenItems(result.groups).filter((i) => i.card && !seen.has(i.card.id) && seen.add(i.card.id)).map((i) => ({ id: i.card!.id, card: i.card, name: i.name, lang: i.entry.language, finish: i.entry.finish }));
  }, [result.groups]);
  useSwipeList('browse', view === 'grid' ? swipeGrid : swipeList);

  const { sets, tags, languages, commonSubtypes } = useMemo(() => {
    const subCounts = new Map<string, number>();
    const sets = new Map<string, string>();
    const tags = new Set<string>();
    const languages = new Set<string>();
    for (const item of index.items) {
      if (item.card) sets.set(item.card.set, item.card.set_name);
      for (const st of new Set(subtypesOf(item.card?.type_line ?? ''))) subCounts.set(st, (subCounts.get(st) ?? 0) + 1);
      item.entry.tags.forEach((t) => tags.add(t));
      languages.add(item.entry.language);
    }
    return { sets: [...sets.entries()].sort((a, b) => a[1].localeCompare(b[1])), tags: [...tags].sort(), languages: [...languages].sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b))),
      commonSubtypes: [...subCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 24).map(([st]) => st),
    };
  }, [index]);

  const set = <K extends keyof BrowseFilters>(k: K, v: BrowseFilters[K]) => setFilters({ ...filters, [k]: v });
  const chipCount = Object.values(filters).reduce((s, v) => s + (v as string[]).length, 0) + advancedCount(adv);
  const activeCount = chipCount + (query.trim() ? 1 : 0);
  const clearAll = () => {
    setFilters(EMPTY_FILTERS);
    setAdv(EMPTY_ADVANCED);
    setQuery('');
  };

  const applyView = (v: SavedView) => {
    setFilters({ ...EMPTY_FILTERS, ...v.filters });
    setAdv({ ...EMPTY_ADVANCED, ...v.advanced });
    setQuery(v.query);
    setSort(v.sort);
    setDir(defaultDir(v.sort));
  };
  const saveView = async () => {
    const v: SavedView = { id: uuid(), name: viewName.trim(), query, filters, sort, advanced: advancedCount(adv) ? adv : undefined };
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
          <Icon name="filter" size={16} /> Filters{chipCount ? ` (${chipCount})` : ''}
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

      <div className="relative mb-2">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input
          className="input pl-10 pr-10"
          data-search-box
          type="search"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder='Search: "bolt", o:draw cmc<=3, otag:ramp'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search your collection"
        />
        {query && (
          <button className="icon-btn absolute right-0 top-0 text-muted" aria-label="Clear search" onClick={() => setQuery('')}>
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <div className="mb-2 flex">
        <SearchScopeButton scope={scope} />
      </div>
      {result.errors.filter((er) => !er.startsWith('Scryfall:')).length > 0 && (
        <p className="mb-2 text-xs text-warn" role="alert">
          {result.errors.filter((er) => !er.startsWith('Scryfall:')).join(' · ')}
        </p>
      )}
      {scry.terms.length > 0 && (
        <div className="mb-2">
          <ScryfallStatus query={fullQuery} terms={scry.terms} results={scry.results} />
        </div>
      )}

      {showFilters && (
        <div className="card mb-3 flex flex-col gap-2 p-3">
          <FilterSection title="Name, rules text & type line" defaultOpen count={(['name', 'text', 'typeLine'] as const).filter((k) => adv[k].trim()).length}>
            <CardTextFields adv={adv} onChange={setAdv} />
          </FilterSection>
          <FilterSection title="Color, type & rarity" defaultOpen count={filters.colors.length + filters.types.length + filters.rarities.length + adv.identity.length + adv.supertypes.length + adv.subtypes.length}>
            <div>
              <div className="section-title mb-1.5">Color</div>
              <FilterChips
                label="Color"
                options={COLORS.map((c) => ({ value: c.value, label: <><ColorDot color={c.value} /> {c.label}</> }))}
                selected={filters.colors}
                onChange={(v) => set('colors', v)}
              />
              {filters.colors.length > 0 && (
                <div className="mt-2">
                  <ColorModeSelect adv={adv} onChange={setAdv} />
                </div>
              )}
            </div>
            <div>
              <div className="section-title mb-1.5">Commander color identity</div>
              <IdentityChips adv={adv} onChange={setAdv} />
              <p className="mt-1 text-xs text-muted">Cards that fit in a deck of these colors. Colorless on its own: cards for a colorless commander.</p>
            </div>
            <div>
              <div className="section-title mb-1.5">Type</div>
              <FilterChips label="Type" options={TYPE_FILTERS.map((t) => ({ value: t, label: cap(t) }))} selected={filters.types} onChange={(v) => set('types', v)} />
            </div>
            <TypeLineFilters adv={adv} onChange={setAdv} popularSubtypes={commonSubtypes} />
            <div>
              <div className="section-title mb-1.5">Rarity</div>
              <FilterChips label="Rarity" options={RARITIES.map((r) => ({ value: r, label: cap(r) }))} selected={filters.rarities} onChange={(v) => set('rarities', v)} />
            </div>
          </FilterSection>
          <FilterSection title="Scryfall tags" defaultOpen count={adv.oracleTags.length + adv.artTags.length}>
            <ScryfallTagFilters adv={adv} onChange={setAdv} />
          </FilterSection>
          <FilterSection title="Mana value, power & toughness" count={(['mv', 'power', 'toughness'] as const).filter((k) => adv[k].value.trim()).length}>
            <StatsFields adv={adv} onChange={setAdv} />
          </FilterSection>
          <FilterSection title="Keywords" count={adv.keywords.length}>
            <KeywordFilters adv={adv} onChange={setAdv} />
          </FilterSection>
          <FilterSection title="Formats" count={adv.formats.length}>
            <FormatChips adv={adv} onChange={setAdv} />
            <p className="text-xs text-muted">Legal in every format you pick.</p>
          </FilterSection>
          <FilterSection title="Printing, art & finish" count={adv.printing.length + filters.finishes.length + (adv.artist.trim() ? 1 : 0) + (adv.flavor.trim() ? 1 : 0)}>
            <div>
              <div className="section-title mb-1.5">Printing</div>
              <PrintingChips adv={adv} onChange={setAdv} />
            </div>
            <div>
              <div className="section-title mb-1.5">Finish</div>
              <FilterChips label="Finish" options={FINISHES.map((f) => ({ value: f, label: FINISH_LABEL[f] }))} selected={filters.finishes} onChange={(v) => set('finishes', v as BrowseFilters['finishes'])} />
            </div>
            <ArtFields adv={adv} onChange={setAdv} />
          </FilterSection>
          <FilterSection
            title="Your copies: where, price, condition & tags"
            count={adv.places.length + adv.languages.length + (adv.condition ? 1 : 0) + (adv.priceMin.trim() ? 1 : 0) + (adv.priceMax.trim() ? 1 : 0) + filters.priceBands.length + filters.tags.length}
          >
            <CopyFields adv={adv} onChange={setAdv} languages={languages} />
            <div>
              <div className="section-title mb-1.5">Price</div>
              <FilterChips label="Price" options={PRICE_BANDS.map((b) => ({ value: b.id, label: b.label }))} selected={filters.priceBands} onChange={(v) => set('priceBands', v)} />
            </div>
            {tags.length > 0 && (
              <div>
                <div className="section-title mb-1.5">Your tags</div>
                <FilterChips label="Your tags" options={tags.map((t) => ({ value: t, label: `#${t}` }))} selected={filters.tags} onChange={(v) => set('tags', v)} />
              </div>
            )}
          </FilterSection>
          <FilterSection title={`Set (${filters.sets.length ? `${filters.sets.length} selected` : 'any'})`} count={filters.sets.length}>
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
          </FilterSection>
          {advText && (
            <p className="text-xs text-muted">
              As search syntax: <code className="break-all rounded bg-raised px-1 font-mono text-[11px] text-ink">{advText}</code>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-sm" onClick={clearAll} disabled={!activeCount}>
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
          {plural(result.groups.length, 'card')} · {plural(result.groups.reduce((s, g) => s + g.total, 0), 'copy')}
          {scry.loading && ' so far'}
        </span>
        <SortControl sort={sort} dir={dir} onSort={(s) => (setSort(s), setDir(defaultDir(s)))} onDir={setDir} />
        {view === 'grid' && <CardSizeControl />}
        <button className="icon-btn" aria-label={view === 'grid' ? 'Show as list' : 'Show as grid'} onClick={() => setView(view === 'grid' ? 'list' : 'grid')}>
          <Icon name={view === 'grid' ? 'list' : 'grid'} />
        </button>
        <button className="btn btn-sm btn-primary" disabled={!result.groups.length} onClick={() => setFlipAt(0)}>
          <Icon name="layers" size={16} /> Flip
        </button>
      </div>

      {result.groups.length === 0 ? (
        <ScryfallEmpty loading={scry.loading} failed={scry.failed}>
          <EmptyState icon="filter" title="No cards match these filters" />
        </ScryfallEmpty>
      ) : view === 'grid' ? (
        <div data-swipe="browse" data-swipe-title="Browse">
        <VirtualGrid items={result.groups} minColumnWidth={px} rowHeightRatio={680 / 488 + 0.28} getKey={(g) => g.key} renderItem={(g) => <GridTile group={g} />} />
        </div>
      ) : (
        <div data-swipe="browse" data-swipe-title="Browse">
          <VirtualList items={result.groups} estimateSize={110} getKey={(g) => g.key} renderItem={(g) => <ResultRow group={g} />} />
        </div>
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

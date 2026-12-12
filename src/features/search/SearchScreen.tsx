import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { ScryfallEmpty, ScryfallStatus, useQueryScryfall } from './ScryfallStatus';
import { Link, useNavigate } from 'react-router-dom';
import { useCollection, useSessionState } from '../../db/hooks';
import { EMPTY_FILTERS, type SortKey } from '../../db/types';
import { defaultDir, search, type ResultGroup } from '../../search/engine';
import { VirtualList } from '../../components/VirtualList';
import { EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { Carousel } from '../../components/Carousel';
import { FlipSlide, ResultRow, flattenItems } from './ResultViews';
import { useSwipeList } from '../../components/CardSwipe';
import { HealthCard } from '../storage/HealthCard';
import { BackupReminder } from '../settings/BackupReminder';
import { MoveDialog } from './MoveDialog';
import { Dialog } from '../../components/Dialog';
import { addTagToEntries } from '../../db/repo';
import { SearchScopeButton, useScopedIndex } from './SearchScope';
import { useToast } from '../../components/Toast';
import { plural } from '../../lib/format';
import { SellDialog } from '../sell/SellDialog';

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'name', label: 'Name' },
  { value: 'price', label: 'Price' },
  { value: 'cmc', label: 'Mana value' },
  { value: 'color', label: 'Color' },
  { value: 'set', label: 'Set' },
  { value: 'added', label: 'Date added' },
  { value: 'location', label: 'Location' },
];

export function SortControl({ sort, dir, onSort, onDir }: { sort: SortKey; dir: 'asc' | 'desc'; onSort: (s: SortKey) => void; onDir: (d: 'asc' | 'desc') => void }) {
  return (
    <div className="flex items-center gap-1">
      <label className="sr-only" htmlFor="sort">
        Sort by
      </label>
      <select id="sort" className="select min-w-0 max-w-[10.5rem] py-0" value={sort} onChange={(e) => onSort(e.target.value as SortKey)}>
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <button className="icon-btn" aria-label={`Sort ${dir === 'asc' ? 'ascending' : 'descending'}, tap to flip`} onClick={() => onDir(dir === 'asc' ? 'desc' : 'asc')}>
        <span className="font-mono text-sm">{dir === 'asc' ? '↑' : '↓'}</span>
      </button>
    </div>
  );
}

const EXAMPLES = ['c:r t:instant cmc<=2', 'r:mythic', 'tag:trade', 'is:foil price>5', 'bag:B1-R1-01', 't:"legendary creature" id:wub'];

export function SearchScreen() {
  const { entries, boxes, loaded } = useCollection();
  const scope = useScopedIndex();
  const { index } = scope;
  const [query, setQuery] = useSessionState('search.q', '');
  const [sort, setSort] = useSessionState<SortKey>('search.sort', 'relevance');
  const [dir, setDir] = useSessionState<'asc' | 'desc'>('search.dir', 'asc');
  const deferred = useDeferredValue(query);
  const [flipAt, setFlipAt] = useState<number | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const [sellOpen, setSellOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [tag, setTag] = useState('');
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  /** Opens Browse with this search and the filter form open (colors, Scryfall tags, rules text, …). */
  const openFilters = () => {
    try {
      sessionStorage.setItem('bk:browse.q', JSON.stringify(query));
      sessionStorage.setItem('bk:browse.showFilters', 'true');
    } catch {
      /* ignore */
    }
    navigate('/browse');
  };

  const scry = useQueryScryfall(deferred);
  const result = useMemo(() => {
    const effectiveSort: SortKey = sort === 'relevance' && !deferred.trim() ? 'name' : sort;
    return search(index, deferred, EMPTY_FILTERS, effectiveSort, sort === 'relevance' ? 'asc' : dir, scry.results);
  }, [index, deferred, sort, dir, scry.results]);
  const flipItems = useMemo(() => (flipAt !== null ? flattenItems(result.groups) : []), [flipAt, result.groups]);
  // Tapping a card on a phone swipes through the results, one slide per printing.
  const swipeItems = useMemo(() => {
    const seen = new Set<string>();
    return flattenItems(result.groups).filter((i) => i.card && !seen.has(i.card.id) && seen.add(i.card.id)).map((i) => ({ id: i.card!.id, card: i.card, name: i.name, lang: i.entry.language, finish: i.entry.finish }));
  }, [result.groups]);
  useSwipeList('search', selecting ? [] : swipeItems);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleGroup = (g: ResultGroup) =>
    setSelected((s) => {
      const n = new Set(s);
      const all = g.items.every((i) => n.has(i.entry.id));
      for (const i of g.items) {
        if (all) n.delete(i.entry.id);
        else n.add(i.entry.id);
      }
      return n;
    });
  const selectedCards = entries.filter((e) => selected.has(e.id)).reduce((s, e) => s + e.quantity, 0);

  return (
    <div>
      <div className="sticky top-[44px] z-10 -mx-4 bg-bg px-4 pb-2 pt-2 backdrop-blur min-[900px]:top-0">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={inputRef}
            data-search-box
            type="search"
            enterKeyHint="search"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="input pl-10 pr-10"
            placeholder='Search: "bolt", c:r t:instant cmc<=2, otag:ramp'
            aria-label="Search your collection"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button className="icon-btn absolute right-0 top-0 text-muted" aria-label="Clear search" onClick={() => (setQuery(''), inputRef.current?.focus())}>
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
        <div className="mt-2 flex">
          <SearchScopeButton scope={scope} />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span className="flex-1 truncate text-xs text-muted" aria-live="polite">
            {entries.length > 0 && `${plural(result.groups.length, 'card')} · ${plural(result.matchedEntries, 'stack')} · ${result.tookMs.toFixed(0)} ms${scry.loading ? " · checking Scryfall…" : ""}`}
          </span>
          <SortControl sort={sort} dir={dir} onSort={(s) => (setSort(s), setDir(defaultDir(s)))} onDir={setDir} />
          <button className="btn btn-sm" onClick={openFilters}>
            <Icon name="filter" size={16} /> Filters
          </button>
          <button className="icon-btn" aria-label="Flip through results" title="Flip through" disabled={!result.groups.length} onClick={() => setFlipAt(0)}>
            <Icon name="layers" />
          </button>
          <button
            className={`icon-btn ${selecting ? 'bg-accent/15 text-accent' : ''}`}
            aria-pressed={selecting}
            aria-label="Select cards to move"
            title="Select"
            onClick={() => {
              setSelecting(!selecting);
              setSelected(new Set());
            }}
          >
            <Icon name="check" />
          </button>
        </div>
        {result.errors.filter((er) => !er.startsWith('Scryfall:')).length > 0 && (
          <p className="mt-1 text-xs text-warn" role="alert">
            {result.errors.filter((er) => !er.startsWith('Scryfall:')).join(' · ')}
          </p>
        )}
        <ScryfallStatus query={deferred} terms={scry.terms} results={scry.results} />
      </div>

      {!query && (
        <div className="mb-3 flex flex-col gap-3">
          <BackupReminder />
          <HealthCard compact />
        </div>
      )}

      {loaded && entries.length === 0 ? (
        boxes.length === 0 ? (
          <EmptyState icon="box" title="Create your first box" action={<Link className="btn btn-primary" to="/storage">Go to Storage</Link>}>
            Boxes hold rows of team bags. Start with a Monster 3200 box.
          </EmptyState>
        ) : (
          <EmptyState
            icon="import"
            title="No cards yet"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Link className="btn btn-primary" to="/import">
                  Import a stack
                </Link>
                <Link className="btn" to="/add">
                  Quick add
                </Link>
              </div>
            }
          >
            Scan a bag's worth of cards in ManaBox, export a CSV and import it. Or load demo data in Settings.
          </EmptyState>
        )
      ) : result.groups.length === 0 && (scry.loading || scry.failed) ? (
        <ScryfallEmpty loading={scry.loading} failed={scry.failed}>
          {null}
        </ScryfallEmpty>
      ) : result.groups.length === 0 ? (
        <EmptyState icon="search" title="No matches">
          <p>Try fewer words, or one of these:</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {EXAMPLES.map((ex) => (
              <button key={ex} className="chip font-mono text-xs" onClick={() => setQuery(ex)}>
                {ex}
              </button>
            ))}
          </div>
        </EmptyState>
      ) : (
        <div data-swipe={selecting ? undefined : 'search'} data-swipe-title="Search">
          <VirtualList
            items={result.groups}
            estimateSize={110}
            getKey={(g) => g.key}
            renderItem={(g) => <ResultRow group={g} selectable={selecting} selected={selected} onToggle={toggle} onToggleGroup={toggleGroup} />}
          />
        </div>
      )}

      {selecting && selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-[64px] z-30 px-4 min-[900px]:bottom-4 min-[900px]:left-60">
          <div className="mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-accent/60 bg-raised p-2 shadow-xl">
            <span className="flex-1 px-2 text-sm">
              {plural(selected.size, 'stack')} · {plural(selectedCards, 'card')}
            </span>
            <button className="btn btn-sm" onClick={() => setTagOpen(true)}>
              <Icon name="tag" size={16} /> Tag
            </button>
            <button className="btn btn-sm" onClick={() => setSellOpen(true)} title="Record that you sold these, together for one price">
              <Icon name="trend" size={16} /> Sell
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setMoveOpen(true)}>
              <Icon name="move" size={16} /> Move to bag…
            </button>
          </div>
        </div>
      )}

      {sellOpen && (
        <SellDialog
          items={index.items.filter((i) => selected.has(i.entry.id))}
          wholeStacks
          onClose={() => setSellOpen(false)}
          onDone={() => {
            setSelected(new Set());
            setSelecting(false);
          }}
        />
      )}
      <MoveDialog
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        moves={[...selected].map((id) => ({ entryId: id, max: entries.find((e) => e.id === id)?.quantity }))}
        onDone={() => {
          setSelected(new Set());
          setSelecting(false);
        }}
      />
      <Dialog
        open={tagOpen}
        onClose={() => setTagOpen(false)}
        title="Add a tag"
        footer={
          <button
            className="btn btn-primary"
            disabled={!tag.trim()}
            onClick={async () => {
              await addTagToEntries([...selected], tag);
              toast.show({ message: `Tagged ${selected.size} stack(s) #${tag.trim().toLowerCase()}`, tone: 'success' });
              setTag('');
              setTagOpen(false);
            }}
          >
            Add tag
          </button>
        }
      >
        <input className="input" placeholder="e.g. trade" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag" />
      </Dialog>

      {flipAt !== null && (
        <Carousel
          items={flipItems}
          startIndex={flipAt}
          onClose={() => setFlipAt(null)}
          getKey={(i) => i.entry.id}
          title={query ? `Results for “${query}”` : 'All cards'}
          renderSlide={(item) => <FlipSlide item={item} />}
        />
      )}
    </div>
  );
}

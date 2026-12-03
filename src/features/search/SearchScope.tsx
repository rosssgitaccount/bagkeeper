import { useMemo, useState } from 'react';
import { useCollection } from '../../db/hooks';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { bindersOf } from '../../storage/binders';
import { describeScope, isAreaOn, listAreas, SCOPE_PRESETS, scopeIndex, toggleArea, toggleGroup, useSearchExclude, type AreaGroup } from '../../search/scope';

/** The collection index limited to the storage areas ticked for searching (shared by Search and Browse). */
export function useScopedIndex() {
  const { index, pullLists, settings } = useCollection();
  const [exclude, setExclude] = useSearchExclude();
  const binderNames = useMemo(() => new Map(bindersOf(settings).map((b) => [b.id, b.name])), [settings]);
  const areas = useMemo(() => listAreas(index, pullLists, binderNames), [index, pullLists, binderNames]);
  const scoped = useMemo(() => scopeIndex(index, exclude, pullLists), [index, exclude, pullLists]);
  return { index: scoped, areas, exclude, setExclude, label: describeScope(exclude, areas) };
}

const GROUP_TITLE: Record<AreaGroup, string> = { bags: 'Storage', inbox: 'Storage', binder: 'Binders', deck: 'Decks', cube: 'Cubes', pulls: 'Pull lists' };

/** "Searching: Everything except decks" — tap to tick which storage areas to search. */
export function SearchScopeButton({ scope }: { scope: ReturnType<typeof useScopedIndex> }) {
  const [open, setOpen] = useState(false);
  const { areas, exclude, setExclude, label } = scope;
  const narrowed = label !== 'Everything';
  const sections = useMemo(() => {
    const out: { title: string; group?: AreaGroup; areas: typeof areas }[] = [];
    for (const a of areas) {
      const title = GROUP_TITLE[a.group];
      const last = out[out.length - 1];
      if (last?.title === title) last.areas.push(a);
      else out.push({ title, group: a.group === 'bags' || a.group === 'inbox' || a.group === 'pulls' ? undefined : a.group, areas: [a] });
    }
    return out;
  }, [areas]);
  return (
    <>
      <button className={`btn btn-sm max-w-full ${narrowed ? 'border-accent text-accent' : ''}`} onClick={() => setOpen(true)} title="Choose where to search">
        <Icon name="box" size={16} /> <span className="truncate">Searching: {label}</span>
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Where to search"
        footer={
          <button className="btn btn-primary flex-1" onClick={() => setOpen(false)}>
            Done
          </button>
        }
      >
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick choices">
            {SCOPE_PRESETS.map((p) => (
              <button key={p.label} className="chip" aria-pressed={label === p.label} onClick={() => setExclude(p.exclude)}>
                {p.label}
              </button>
            ))}
          </div>
          {sections.map((sct) => {
            const allOn = sct.areas.every((a) => isAreaOn(a.key, exclude));
            const someOn = sct.areas.some((a) => isAreaOn(a.key, exclude));
            return (
              <section key={sct.title}>
                <div className="mb-1 flex items-center gap-2">
                  {sct.group && sct.areas.length > 1 ? (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[rgb(var(--accent))]"
                        checked={allOn}
                        ref={(el) => {
                          if (el) el.indeterminate = someOn && !allOn;
                        }}
                        onChange={() => setExclude(toggleGroup(exclude, sct.group!, areas))}
                      />
                      <span className="section-title">All {sct.title.toLowerCase()}</span>
                    </label>
                  ) : (
                    <span className="section-title">{sct.title}</span>
                  )}
                </div>
                <ul className="card divide-y divide-line">
                  {sct.areas.map((a) => (
                    <li key={a.key}>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3">
                        <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={isAreaOn(a.key, exclude)} onChange={() => setExclude(toggleArea(exclude, a.key, areas))} />
                        <span className="min-w-0 flex-1 truncate">{a.label}</span>
                        <span className="text-xs tabular-nums text-muted">{a.cards} card{a.cards === 1 ? '' : 's'}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <p className="text-xs text-muted">Applies to Search and Browse, and is remembered on this device. “All decks” off also leaves out decks you add later.</p>
        </div>
      </Dialog>
    </>
  );
}

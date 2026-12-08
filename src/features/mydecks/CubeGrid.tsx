import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CardImage } from '../../components/CardImage';
import { CardZoom, useCardZoom } from '../../components/CardZoom';
import { FoilMark } from '../../components/FoilMark';
import type { SearchItem } from '../../search/matcher';
import type { Entry } from '../../db/types';
import { SECTIONS, sectionOf } from '../../decks/draft';

/** For a planned card: how many of your own copies cover it, where one is, and whether it's waiting in Tasks. */
export type PlanInfo = (wish: Entry) => { yours: number; where?: string; tasked: boolean; elsewhere?: string };

export type GridSize = 'S' | 'M' | 'L' | 'XL';
export const GRID_SIZES: { value: GridSize; label: string; px: number }[] = [
  { value: 'S', label: 'Small', px: 110 },
  { value: 'M', label: 'Medium', px: 170 },
  { value: 'L', label: 'Large', px: 240 },
  { value: 'XL', label: 'Huge', px: 320 },
];

/** A setting kept on this device (localStorage). */
export function useDeviceState<T extends string>(key: string, initial: () => T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return (localStorage.getItem(`bk:${key}`) as T | null) ?? initial();
    } catch {
      return initial();
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(`bk:${key}`, value);
    } catch {
      /* storage blocked: keep it for this visit only */
    }
  }, [key, value]);
  return [value, setValue];
}

/** How a planned card stands: still to get (faded), or yours but not moved in yet (and where it is). Null for cards in the deck. */
export function planStatus(i: SearchItem, planInfo?: PlanInfo): { faded: boolean; text: string; title: string } | null {
  if (i.entry.locationType !== 'wish') return null;
  const p = planInfo?.(i.entry) ?? { yours: 0, tasked: false };
  const q = i.entry.quantity;
  if (!p.yours && p.elsewhere) return { faded: true, text: `Yours · ${p.elsewhere}`, title: `Yours, but not to spare: ${p.elsewhere}` };
  if (!p.yours) return { faded: true, text: 'To get', title: 'Not in your collection yet (on your wishlist)' };
  const text = p.tasked ? 'In Tasks' : p.yours >= q ? `Yours${p.where ? ` · ${p.where}` : ''}` : `${p.yours} of ${q} yours`;
  return { faded: false, text, title: p.tasked ? `Yours, waiting in Tasks to move in${p.where ? ` from ${p.where}` : ''}` : `Yours${p.where ? `, in ${p.where}` : ''}: not moved in yet` };
}

const sectionKey = (i: SearchItem) => sectionOf({ colors: i.card?.colors ?? [], typeLine: i.card?.card_faces?.[0]?.type_line ?? i.card?.type_line ?? '' });

/** The cube as pictures, by color like CubeCobra, in a size you choose. Planned cards you own are tagged with where they are; ones still to get are faded. */
export function CubeGrid({ items, size, planInfo }: { items: SearchItem[]; size: GridSize; planInfo?: PlanInfo }) {
  const status = (i: SearchItem) => planStatus(i, planInfo);
  const sections = useMemo(() => {
    const map = new Map<string, SearchItem[]>();
    for (const i of items) map.set(sectionKey(i), [...(map.get(sectionKey(i)) ?? []), i]);
    return SECTIONS.filter((s) => map.has(s)).map((s) => ({ name: s, items: map.get(s)!.sort((a, b) => (a.card?.cmc ?? 0) - (b.card?.cmc ?? 0) || a.name.localeCompare(b.name)) }));
  }, [items]);
  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const zoom = useCardZoom(flat.length);
  const px = GRID_SIZES.find((g) => g.value === size)?.px ?? 170;
  let n = 0;
  const z = zoom.at !== null ? flat[zoom.at] : undefined;
  return (
    <div data-swipe="cube">
      {sections.map((s) => (
        <section key={s.name} className="mb-5">
          <h2 className="section-title mb-1.5">
            {s.name} · {s.items.reduce((t, i) => t + i.entry.quantity, 0)}
          </h2>
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${px}px, 45%), 1fr))` }}>
            {s.items.map((i) => {
              const at = n++;
              const st = status(i);
              return (
                <Link
                  key={i.entry.id}
                  to={i.card ? `/card/${i.card.id}` : '#'}
                  className="relative block rounded-[4.75%] hover:ring-2 hover:ring-accent/60"
                  title={`${i.name}${st ? ` (${st.title})` : ''}`}
                  aria-label={`${i.name}${st ? `, ${st.text}` : ''}`}
                  {...zoom.hover(at)}
                >
                  <CardImage card={i.card} name={i.name} size={px >= 150 ? 'normal' : 'small'} lang={i.entry.language} className={st?.faded ? 'opacity-45 grayscale-[60%]' : ''} />
                  <span className="absolute left-1 top-1">
                    <FoilMark finish={i.entry.finish} />
                  </span>
                  {i.entry.quantity > 1 && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{i.entry.quantity}</span>}
                  {st && <span className={`absolute inset-x-1 bottom-1 truncate rounded px-1 py-0.5 text-center text-[10px] font-bold uppercase tracking-wide ${st.faded ? 'bg-black/80 text-white' : 'bg-ok/90 text-black'}`}>{st.text}</span>}
                </Link>
              );
            })}
          </div>
        </section>
      ))}
      {z && <CardZoom card={z.card} name={z.name} lang={z.entry.language} caption={` · ${sectionKey(z)}${status(z) ? ` · ${status(z)!.title}` : ''}`} onClose={zoom.close} />}
    </div>
  );
}

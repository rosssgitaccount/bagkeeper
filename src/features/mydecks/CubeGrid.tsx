import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CardImage } from '../../components/CardImage';
import { CardZoom, useCardZoom } from '../../components/CardZoom';
import { FoilMark } from '../../components/FoilMark';
import type { SearchItem } from '../../search/matcher';
import { SECTIONS, sectionOf } from '../../decks/draft';

export type GridSize = 'S' | 'M' | 'L' | 'XL';
export const GRID_SIZES: { value: GridSize; label: string; px: number }[] = [
  { value: 'S', label: 'Small', px: 110 },
  { value: 'M', label: 'Medium', px: 170 },
  { value: 'L', label: 'Large', px: 240 },
  { value: 'XL', label: 'Huge', px: 320 },
];

/** A setting kept on this device (localStorage). */
export function useDeviceState<T extends string>(key: string, initial: () => T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => (localStorage.getItem(`bk:${key}`) as T | null) ?? initial());
  useEffect(() => localStorage.setItem(`bk:${key}`, value), [key, value]);
  return [value, setValue];
}

const sectionKey = (i: SearchItem) => sectionOf({ colors: i.card?.colors ?? [], typeLine: i.card?.card_faces?.[0]?.type_line ?? i.card?.type_line ?? '' });

/** The cube as pictures, by color like CubeCobra, in a size you choose. Planned cards are faded. */
export function CubeGrid({ items, size }: { items: SearchItem[]; size: GridSize }) {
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
    <div>
      {sections.map((s) => (
        <section key={s.name} className="mb-5">
          <h2 className="section-title mb-1.5">
            {s.name} · {s.items.reduce((t, i) => t + i.entry.quantity, 0)}
          </h2>
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${px}px, 45%), 1fr))` }}>
            {s.items.map((i) => {
              const at = n++;
              const planned = i.entry.locationType === 'wish';
              return (
                <Link
                  key={i.entry.id}
                  to={i.card ? `/card/${i.card.id}` : '#'}
                  className="relative block rounded-[4.75%] hover:ring-2 hover:ring-accent/60"
                  title={`${i.name}${planned ? ' (planned: not in the cube yet)' : ''}`}
                  aria-label={`${i.name}${planned ? ', planned' : ''}`}
                  {...zoom.hover(at)}
                >
                  <CardImage card={i.card} name={i.name} size={px >= 150 ? 'normal' : 'small'} lang={i.entry.language} className={planned ? 'opacity-45 grayscale-[60%]' : ''} />
                  <span className="absolute left-1 top-1">
                    <FoilMark finish={i.entry.finish} />
                  </span>
                  {i.entry.quantity > 1 && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 text-xs font-bold text-white">×{i.entry.quantity}</span>}
                  {planned && <span className="absolute inset-x-1 bottom-1 rounded bg-black/80 px-1 py-0.5 text-center text-[10px] font-bold uppercase tracking-wide text-white">Planned</span>}
                </Link>
              );
            })}
          </div>
        </section>
      ))}
      {z && <CardZoom card={z.card} name={z.name} lang={z.entry.language} caption={` · ${sectionKey(z)}${z.entry.locationType === 'wish' ? ' · planned' : ''}`} onClose={zoom.close} />}
    </div>
  );
}

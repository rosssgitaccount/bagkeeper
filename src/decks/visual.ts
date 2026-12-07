// Grouping a deck's cards for the picture views (stacks by mana value, type or color, like the big deck
// sites do), and drawing sample hands.
import type { CachedCard } from '../db/types';
import { frontFace, nameKey } from '../lib/text';
import { cardType, TYPE_ORDER } from './building';
import { SECTIONS, sectionOf } from './draft';

export type GroupBy = 'mv' | 'type' | 'color';
export type SortBy = 'name' | 'mv' | 'price';

export const GROUP_BY: { value: GroupBy; label: string }[] = [
  { value: 'mv', label: 'Mana value' },
  { value: 'type', label: 'Type' },
  { value: 'color', label: 'Color' },
];

export const SORT_BY: { value: SortBy; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'mv', label: 'Mana value' },
  { value: 'price', label: 'Price' },
];

export interface VisualCard {
  card?: CachedCard;
  name: string;
}

export interface CardGroup<T> {
  key: string;
  title: string;
  items: T[];
}

const typeLine = (c?: CachedCard) => c?.card_faces?.[0]?.type_line ?? c?.type_line ?? '';
export const isLand = (c?: CachedCard) => /\bLand\b/.test(typeLine(c));
// Double-faced cards keep their colors on the faces, which aren't cached: their color identity is close enough.
const colorsOf = (c?: CachedCard) => c?.colors ?? c?.color_identity ?? [];
const MV_MAX = 7;

/** The column a card goes in, and the columns' order. */
function keyOf(c: CachedCard | undefined, by: GroupBy): string {
  if (by === 'type') return cardType(c);
  if (by === 'color') return sectionOf({ colors: colorsOf(c), typeLine: typeLine(c) });
  if (isLand(c)) return 'Land';
  return String(Math.min(MV_MAX, Math.floor(c?.cmc ?? 0)));
}

function order(by: GroupBy): string[] {
  if (by === 'type') return TYPE_ORDER.slice(1);
  if (by === 'color') return SECTIONS;
  return [...Array.from({ length: MV_MAX + 1 }, (_, i) => String(i)), 'Land'];
}

function title(key: string, by: GroupBy): string {
  if (key === 'Commander') return 'Commander';
  if (by === 'mv') return key === 'Land' ? 'Lands' : key === String(MV_MAX) ? `${MV_MAX}+ mana` : `${key} mana`;
  if (by === 'type') return key === 'Other' ? 'Other' : `${key}s`.replace(/ys$/, 'ies');
  return key === 'Land' ? 'Lands' : key;
}

/** Cards in columns: the commander(s) first, then by mana value (lands on their own), type or color. */
export function groupCards<T extends VisualCard>(items: T[], by: GroupBy, commanders: string[], compare: (a: T, b: T) => number): CardGroup<T>[] {
  const cmd = new Set(commanders.map((n) => nameKey(frontFace(n))));
  const map = new Map<string, T[]>();
  for (const i of items) {
    const k = cmd.has(nameKey(frontFace(i.name))) ? 'Commander' : keyOf(i.card, by);
    map.set(k, [...(map.get(k) ?? []), i]);
  }
  return ['Commander', ...order(by)].filter((k) => map.has(k)).map((k) => ({ key: k, title: title(k, by), items: map.get(k)!.sort(compare) }));
}

/** A Fisher–Yates shuffle (a copy). */
export function shuffle<T>(list: T[], rand: () => number = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** One entry per copy, leaving out the commander(s) (they start in the command zone). */
export function library<T extends VisualCard & { quantity: number }>(items: T[], commanders: string[]): T[] {
  const cmd = new Set(commanders.map((n) => nameKey(frontFace(n))));
  return items.filter((i) => !cmd.has(nameKey(frontFace(i.name)))).flatMap((i) => Array.from({ length: Math.max(0, i.quantity) }, () => i));
}

// Lays the Binder's cards out in pockets and pages, like the physical binder.
import type { BinderOrder } from '../db/types';
import { usdPrice } from '../lib/format';
import type { SearchItem } from '../search/matcher';

export interface Pocket {
  item: SearchItem;
  /** Copies in this pocket (1 unless copies share a pocket). */
  quantity: number;
}

export interface BinderLayoutSettings {
  binderCols: number;
  binderRows: number;
  binderOrder: BinderOrder;
  binderStackCopies: boolean;
}

const COLOR_RANK = (colors: string[], type: string): number => {
  if (/Land/.test(type) && !colors.length) return 8;
  if (!colors.length) return 7;
  if (colors.length > 1) return 6;
  return ['W', 'U', 'B', 'R', 'G'].indexOf(colors[0]) + 1;
};

function collector(n: string | undefined): number {
  const m = /\d+/.exec(n ?? '');
  return m ? Number(m[0]) : 0;
}

export function sortBinder(items: SearchItem[], order: BinderOrder): SearchItem[] {
  const byName = (a: SearchItem, b: SearchItem) => a.name.localeCompare(b.name);
  const sorted = [...items];
  switch (order) {
    case 'name':
      return sorted.sort((a, b) => byName(a, b) || (a.card?.set ?? '').localeCompare(b.card?.set ?? ''));
    case 'set':
      return sorted.sort(
        (a, b) =>
          (a.card?.released_at ?? '').localeCompare(b.card?.released_at ?? '') ||
          (a.card?.set ?? '').localeCompare(b.card?.set ?? '') ||
          collector(a.card?.collector_number) - collector(b.card?.collector_number) ||
          byName(a, b),
      );
    case 'color':
      return sorted.sort((a, b) => COLOR_RANK(a.card?.colors ?? [], a.card?.type_line ?? '') - COLOR_RANK(b.card?.colors ?? [], b.card?.type_line ?? '') || byName(a, b));
    case 'price':
      return sorted.sort((a, b) => (usdPrice(b.card, b.entry.finish) ?? 0) - (usdPrice(a.card, a.entry.finish) ?? 0) || byName(a, b));
    default:
      return sorted.sort((a, b) => (a.entry.bagSeq ?? 0) - (b.entry.bagSeq ?? 0) || a.entry.addedAt - b.entry.addedAt || byName(a, b));
  }
}

/** Pages of pockets (the last page may be partly empty). */
export function layoutBinder(items: SearchItem[], s: BinderLayoutSettings): Pocket[][] {
  const per = Math.max(1, s.binderCols * s.binderRows);
  const pockets: Pocket[] = [];
  for (const item of sortBinder(items, s.binderOrder)) {
    if (s.binderStackCopies) pockets.push({ item, quantity: item.entry.quantity });
    else for (let k = 0; k < item.entry.quantity; k++) pockets.push({ item, quantity: 1 });
  }
  const pages: Pocket[][] = [];
  for (let k = 0; k < pockets.length; k += per) pages.push(pockets.slice(k, k + per));
  return pages;
}

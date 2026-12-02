import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';

/** Window-scrolling virtualized list (rows measured dynamically). */
export function VirtualList<T>({
  items,
  estimateSize,
  renderItem,
  getKey,
  overscan = 8,
}: {
  items: T[];
  estimateSize: number;
  renderItem: (item: T, index: number) => ReactNode;
  getKey: (item: T, index: number) => string;
  overscan?: number;
}) {
  const parentRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  // Keep the scroll margin in sync with content above the list (it can change height). Runs every
  // render on purpose; it only sets state when the offset actually changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const top = Math.round(el.getBoundingClientRect().top + window.scrollY);
    if (top !== offset) setOffset(top);
  });
  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => estimateSize,
    overscan,
    scrollMargin: offset,
    getItemKey: (i) => getKey(items[i], i),
  });
  // Row heights are remembered per key and re-measured whenever a row's size changes, so new results
  // need no reset. (Clearing them here made rows already on screen fall back to the estimate, and a
  // tall row, e.g. a card with several printings, overlapped the next one.)
  const virtualItems = virtualizer.getVirtualItems();
  return (
    <div ref={parentRef} style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
      {virtualItems.map((v) => (
        <div
          key={v.key}
          data-index={v.index}
          ref={virtualizer.measureElement}
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${v.start - virtualizer.options.scrollMargin}px)` }}
        >
          {renderItem(items[v.index], v.index)}
        </div>
      ))}
    </div>
  );
}

/** Virtualized grid: items are laid out in rows of `columns`, rows are virtualized. */
export function VirtualGrid<T>({
  items,
  minColumnWidth,
  rowHeightRatio,
  gap = 8,
  renderItem,
  getKey,
}: {
  items: T[];
  minColumnWidth: number;
  /** row height = column width × ratio + extra */
  rowHeightRatio: number;
  gap?: number;
  renderItem: (item: T, index: number) => ReactNode;
  getKey: (item: T) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 360);
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const columns = Math.max(2, Math.floor((width + gap) / (minColumnWidth + gap)));
  const colWidth = (width - gap * (columns - 1)) / columns;
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += columns) rows.push(items.slice(i, i + columns));
  return (
    <div ref={ref} className="w-full">
      <VirtualList
        items={rows}
        estimateSize={colWidth * rowHeightRatio + gap}
        getKey={(row, i) => `${i}:${row.map(getKey).join(',')}`}
        renderItem={(row, ri) => (
          <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap, paddingBottom: gap }}>
            {row.map((item, ci) => (
              <div key={getKey(item)}>{renderItem(item, ri * columns + ci)}</div>
            ))}
          </div>
        )}
      />
    </div>
  );
}

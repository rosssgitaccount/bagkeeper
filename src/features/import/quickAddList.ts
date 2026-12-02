// The list Quick add builds before it's sorted into bags (kept on this device until it's imported,
// so leaving the page or reloading doesn't lose it).
import { useEffect, useState } from 'react';
import type { Condition, Finish } from '../../db/types';

export interface QuickAddItem {
  key: string;
  cardId: string;
  name: string;
  set: string;
  collectorNumber: string;
  quantity: number;
  finish: Finish;
  condition: Condition;
  language: string;
}

const STORAGE_KEY = 'bk:quickadd.list';
const listeners = new Set<(items: QuickAddItem[]) => void>();

function read(): QuickAddItem[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as QuickAddItem[];
  } catch {
    return [];
  }
}

function write(items: QuickAddItem[]) {
  try {
    if (items.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode: the list lives only while the page is open */
  }
  for (const l of listeners) l(items);
}

export function clearQuickAddList() {
  write([]);
}

export function useQuickAddList(): [QuickAddItem[], (update: (items: QuickAddItem[]) => QuickAddItem[]) => void] {
  const [items, setItems] = useState<QuickAddItem[]>(read);
  useEffect(() => {
    listeners.add(setItems);
    return () => {
      listeners.delete(setItems);
    };
  }, []);
  return [items, (update) => write(update(read()))];
}

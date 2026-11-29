import type { Condition, Finish } from '../db/types';

export type ImportFormat = 'manabox' | 'delver' | 'moxfield' | 'text' | 'generic';

export const FORMAT_LABEL: Record<ImportFormat, string> = {
  manabox: 'ManaBox CSV',
  delver: 'Delver Lens CSV',
  moxfield: 'Moxfield collection CSV',
  text: 'Text list',
  generic: 'Unknown CSV (map columns)',
};

/** One parsed line from any import source, in source order. */
export interface ImportRow {
  /** 1-based row/line number in the source. */
  line: number;
  name: string;
  setCode?: string;
  setName?: string;
  collectorNumber?: string;
  quantity: number;
  finish: Finish;
  condition: Condition;
  language: string;
  scryfallId?: string;
  purchasePrice?: number;
  tags?: string[];
}

export interface ParseIssue {
  line: number;
  message: string;
  raw?: string;
}

export interface ParseResult {
  format: ImportFormat;
  rows: ImportRow[];
  issues: ParseIssue[];
  headers?: string[];
}

/** Target fields for the generic column mapper. */
export type MappedField =
  | 'name'
  | 'set'
  | 'setName'
  | 'collector'
  | 'quantity'
  | 'foil'
  | 'condition'
  | 'language'
  | 'scryfallId'
  | 'price'
  | 'tags'
  | 'ignore';

export const MAPPABLE_FIELDS: { value: MappedField; label: string }[] = [
  { value: 'ignore', label: 'Ignore' },
  { value: 'name', label: 'Name' },
  { value: 'set', label: 'Set code' },
  { value: 'setName', label: 'Set name' },
  { value: 'collector', label: 'Collector number' },
  { value: 'quantity', label: 'Quantity' },
  { value: 'foil', label: 'Foil / finish' },
  { value: 'condition', label: 'Condition' },
  { value: 'language', label: 'Language' },
  { value: 'scryfallId', label: 'Scryfall ID' },
  { value: 'price', label: 'Purchase price' },
  { value: 'tags', label: 'Tags' },
];

/** header (exact text) -> field */
export type ColumnMapping = Record<string, MappedField>;

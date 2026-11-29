import Papa from 'papaparse';
import { FIELD_ALIASES, guessMapping, parseDelver, parseGeneric, parseManaBox, parseMoxfield, stripBom } from './csv';
import { headerKey } from './normalize';
import { parseTextList } from './text';
import type { ColumnMapping, ImportFormat, ParseResult } from './types';

function firstLine(text: string): string {
  const s = stripBom(text);
  for (const line of s.split(/\r?\n/)) if (line.trim()) return line;
  return '';
}

/** Returns the CSV headers if the first non-empty line looks like a CSV header row. */
export function csvHeaders(text: string): string[] | null {
  const line = firstLine(text);
  if (!/[,;\t]/.test(line)) return null;
  const parsed = Papa.parse<string[]>(line, { header: false });
  const cells = (parsed.data[0] ?? []).map((c) => String(c).trim()).filter(Boolean);
  if (cells.length < 2) return null;
  const keys = cells.map(headerKey);
  const known = new Set(Object.values(FIELD_ALIASES).flat());
  const recognized = keys.filter((k) => known.has(k)).length;
  // A header row: at least one recognizable column name and no cell that looks like a decklist line.
  if (recognized === 0) {
    // Unknown CSV: every cell is short and non-numeric -> still treat as a header row.
    const headerLike = cells.every((c) => c.length <= 40 && !/^\d+$/.test(c)) && cells.length >= 3;
    return headerLike ? cells : null;
  }
  return cells;
}

/** Detects the import format from the header row. */
export function detectFormat(text: string): ImportFormat {
  const headers = csvHeaders(text);
  if (!headers) return 'text';
  const keys = new Set(headers.map(headerKey));
  if (keys.has('manaboxid') || (keys.has('setcode') && keys.has('setname') && keys.has('purchasepricecurrency'))) {
    return 'manabox';
  }
  if (keys.has('tradelistcount') && keys.has('count') && keys.has('edition')) return 'moxfield';
  const mapping = guessMapping(headers);
  const fields = new Set(Object.values(mapping));
  const hasCard = fields.has('name') || fields.has('scryfallId');
  const hasPrinting = fields.has('set') || fields.has('setName') || fields.has('collector');
  if (hasCard && hasPrinting) return 'delver';
  return 'generic';
}

export interface ParseOptions {
  /** Force a format instead of detecting. */
  format?: ImportFormat;
  /** Column mapping for the generic CSV parser. */
  mapping?: ColumnMapping;
}

export function parseImport(text: string, opts: ParseOptions = {}): ParseResult {
  const format = opts.format ?? detectFormat(text);
  switch (format) {
    case 'manabox':
      return parseManaBox(text);
    case 'moxfield':
      return parseMoxfield(text);
    case 'delver':
      return parseDelver(text);
    case 'generic':
      return parseGeneric(text, opts.mapping ?? guessMapping(csvHeaders(text) ?? []));
    case 'text':
    default:
      return parseTextList(text);
  }
}

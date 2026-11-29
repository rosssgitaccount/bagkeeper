import Papa from 'papaparse';
import type { ColumnMapping, ImportFormat, ImportRow, MappedField, ParseIssue, ParseResult } from './types';
import {
  cleanScryfallId,
  headerKey,
  mapCondition,
  mapFinish,
  mapLanguage,
  parsePrice,
  parseQuantity,
  parseTags,
} from './normalize';

export interface CsvTable {
  headers: string[];
  records: Record<string, string>[];
  /** Source row number (1-based, header is row 1) for each record. */
  lineNumbers: number[];
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function readCsv(text: string): CsvTable {
  const result = Papa.parse<Record<string, string>>(stripBom(text), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });
  const headers = (result.meta.fields ?? []).filter((h) => h !== '');
  const records: Record<string, string>[] = [];
  const lineNumbers: number[] = [];
  result.data.forEach((rec, i) => {
    const values = Object.values(rec).map((v) => (typeof v === 'string' ? v.trim() : ''));
    if (values.every((v) => !v)) return;
    records.push(rec);
    lineNumbers.push(i + 2);
  });
  return { headers, records, lineNumbers };
}

/** Header aliases (normalized with headerKey) for each field. Order matters: first match wins. */
export const FIELD_ALIASES: Record<Exclude<MappedField, 'ignore'>, string[]> = {
  name: ['name', 'cardname', 'card', 'cardtitle', 'title'],
  scryfallId: ['scryfallid', 'scryfalluuid', 'scryfall'],
  set: ['setcode', 'editioncode', 'expansioncode', 'set', 'edition', 'expansion', 'setid'],
  setName: ['setname', 'editionname', 'expansionname'],
  collector: ['collectornumber', 'collectorsnumber', 'collectorno', 'cardnumber', 'number', 'cn', 'collectorid'],
  quantity: ['quantity', 'count', 'qty', 'amount', 'copies', 'havecount'],
  foil: ['foil', 'finish', 'printing', 'isfoil', 'foiled'],
  condition: ['condition', 'cond', 'grade'],
  language: ['language', 'lang'],
  price: ['purchaseprice', 'price', 'pricepaid', 'cost'],
  tags: ['tags', 'tag', 'labels'],
};

/** Best-guess mapping from headers using the alias table. */
export function guessMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<MappedField>();
  const keys = headers.map(headerKey);
  for (const field of Object.keys(FIELD_ALIASES) as Exclude<MappedField, 'ignore'>[]) {
    for (const alias of FIELD_ALIASES[field]) {
      const idx = keys.findIndex((k, i) => k === alias && !mapping[headers[i]]);
      if (idx >= 0 && !used.has(field)) {
        mapping[headers[idx]] = field;
        used.add(field);
        break;
      }
    }
  }
  // "Edition" next to "Edition code" holds the set name.
  if (!used.has('setName')) {
    const idx = keys.findIndex((k, i) => ['edition', 'set', 'expansion'].includes(k) && !mapping[headers[i]]);
    if (idx >= 0) mapping[headers[idx]] = 'setName';
  }
  for (const h of headers) if (!mapping[h]) mapping[h] = 'ignore';
  return mapping;
}

export function headerSignature(headers: string[]): string {
  return headers.map(headerKey).join('|');
}

const SET_CODE_RE = /^[a-z0-9]{2,6}$/i;

/** Converts CSV records to ImportRows with a header->field mapping. */
export function rowsFromMapping(table: CsvTable, mapping: ColumnMapping, format: ImportFormat): ParseResult {
  const byField = new Map<MappedField, string>();
  for (const [header, field] of Object.entries(mapping)) {
    if (field !== 'ignore' && !byField.has(field)) byField.set(field, header);
  }
  const get = (rec: Record<string, string>, field: MappedField) => {
    const h = byField.get(field);
    return h ? (rec[h] ?? '').trim() : '';
  };
  const rows: ImportRow[] = [];
  const issues: ParseIssue[] = [];
  table.records.forEach((rec, i) => {
    const line = table.lineNumbers[i];
    const name = get(rec, 'name');
    const scryfallId = cleanScryfallId(get(rec, 'scryfallId'));
    if (!name && !scryfallId) {
      issues.push({ line, message: 'Row has no card name or Scryfall ID', raw: Object.values(rec).join(', ') });
      return;
    }
    let setCode = get(rec, 'set') || undefined;
    let setName = get(rec, 'setName') || undefined;
    // Some exports put the full set name in an "Edition"/"Set" column.
    if (setCode && !SET_CODE_RE.test(setCode)) {
      setName = setName ?? setCode;
      setCode = undefined;
    }
    const qtyRaw = get(rec, 'quantity');
    const quantity = parseQuantity(qtyRaw, qtyRaw === '' ? 1 : 0);
    if (quantity <= 0) {
      issues.push({ line, message: `Skipped row with quantity "${qtyRaw}"`, raw: name });
      return;
    }
    rows.push({
      line,
      name,
      setCode: setCode?.toLowerCase(),
      setName,
      collectorNumber: get(rec, 'collector') || undefined,
      quantity,
      finish: mapFinish(get(rec, 'foil')),
      condition: mapCondition(get(rec, 'condition')),
      language: mapLanguage(get(rec, 'language')),
      scryfallId,
      purchasePrice: parsePrice(get(rec, 'price')),
      tags: parseTags(get(rec, 'tags')),
    });
  });
  return { format, rows, issues, headers: table.headers };
}

function exactMapping(headers: string[], spec: Record<string, MappedField>): ColumnMapping {
  const mapping: ColumnMapping = {};
  const specByKey = new Map(Object.entries(spec).map(([h, f]) => [headerKey(h), f]));
  for (const h of headers) mapping[h] = specByKey.get(headerKey(h)) ?? 'ignore';
  return mapping;
}

export const MANABOX_COLUMNS: Record<string, MappedField> = {
  Name: 'name',
  'Set code': 'set',
  'Set name': 'setName',
  'Collector number': 'collector',
  Foil: 'foil',
  Quantity: 'quantity',
  'Scryfall ID': 'scryfallId',
  'Purchase price': 'price',
  Condition: 'condition',
  Language: 'language',
};

export const MOXFIELD_COLUMNS: Record<string, MappedField> = {
  Count: 'quantity',
  Name: 'name',
  Edition: 'set',
  Condition: 'condition',
  Language: 'language',
  Foil: 'foil',
  Tags: 'tags',
  'Collector Number': 'collector',
  'Purchase Price': 'price',
};

export function parseManaBox(text: string): ParseResult {
  const table = readCsv(text);
  return rowsFromMapping(table, exactMapping(table.headers, MANABOX_COLUMNS), 'manabox');
}

export function parseMoxfield(text: string): ParseResult {
  const table = readCsv(text);
  return rowsFromMapping(table, exactMapping(table.headers, MOXFIELD_COLUMNS), 'moxfield');
}

/** Delver Lens exports vary by settings, so map by header aliases. */
export function parseDelver(text: string): ParseResult {
  const table = readCsv(text);
  return rowsFromMapping(table, guessMapping(table.headers), 'delver');
}

export function parseGeneric(text: string, mapping: ColumnMapping): ParseResult {
  const table = readCsv(text);
  return rowsFromMapping(table, mapping, 'generic');
}

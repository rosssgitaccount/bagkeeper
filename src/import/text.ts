import type { Finish } from '../db/types';
import type { ImportRow, ParseIssue, ParseResult } from './types';

const SECTION_HEADERS = new Set([
  'about',
  'commander',
  'commanders',
  'deck',
  'main',
  'maindeck',
  'main deck',
  'mainboard',
  'sideboard',
  'side',
  'side board',
  'maybeboard',
  'maybe',
  'considering',
  'companion',
  'companions',
  'tokens',
  'token',
  'lands',
  'land',
  'creatures',
  'creature',
  'instants',
  'instant',
  'sorceries',
  'sorcery',
  'artifacts',
  'artifact',
  'enchantments',
  'enchantment',
  'planeswalkers',
  'planeswalker',
  'battles',
  'battle',
  'other',
  'spells',
]);

function isSectionHeader(line: string): boolean {
  const s = line
    .toLowerCase()
    .replace(/[:]+$/, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .trim();
  return SECTION_HEADERS.has(s);
}

const QTY_RE = /^(\d+)\s*[xX]?\s+(.+)$/;
const SET_RE = /^(.*?)\s+[([]([A-Za-z0-9]{2,6})[)\]](?:\s+([A-Za-z0-9★†\-/]+))?\s*$/;
const MARKER_RE = /\s+\*([A-Za-z]+)\*\s*$/;

export interface TextLine {
  quantity: number;
  name: string;
  setCode?: string;
  collectorNumber?: string;
  finish: Finish;
}

/** Parses one decklist/collection line. Returns null for blank lines, comments and section headers. */
export function parseTextLine(rawLine: string, prevNonEmpty = ''): TextLine | null {
  let s = rawLine.replace(/\t/g, ' ').trim();
  if (!s) return null;
  if (s.startsWith('//') || s.startsWith('#')) return null;
  if (/^name\s+/i.test(s) && prevNonEmpty.trim().toLowerCase() === 'about') return null;
  s = s.replace(/^SB:\s*/i, '');
  if (isSectionHeader(s)) return null;

  let finish: Finish = 'nonfoil';
  let m: RegExpMatchArray | null;
  while ((m = s.match(MARKER_RE))) {
    const tag = m[1].toUpperCase();
    if (tag === 'F' || tag === 'FOIL') finish = 'foil';
    else if (tag === 'E' || tag === 'ETCHED') finish = 'etched';
    s = s.slice(0, m.index).trim();
  }

  let quantity = 1;
  const qm = s.match(QTY_RE);
  if (qm) {
    quantity = Number.parseInt(qm[1], 10);
    s = qm[2].trim();
  }

  let setCode: string | undefined;
  let collectorNumber: string | undefined;
  const sm = s.match(SET_RE);
  if (sm) {
    s = sm[1].trim();
    setCode = sm[2].toLowerCase();
    collectorNumber = sm[3];
  }
  // Moxfield/Archidekt sometimes append a category like "[Ramp]" or tags "#tag" — drop trailing ones.
  s = s.replace(/\s+#\S+$/g, '').trim();
  if (!s || quantity <= 0) return null;
  return { quantity, name: s, setCode, collectorNumber, finish };
}

export function parseTextList(text: string): ParseResult {
  const rows: ImportRow[] = [];
  const issues: ParseIssue[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let prev = '';
  lines.forEach((raw, i) => {
    const parsed = parseTextLine(raw, prev);
    if (raw.trim()) prev = raw;
    if (!parsed) return;
    if (parsed.name.length > 150) {
      issues.push({ line: i + 1, message: 'Line too long to be a card name', raw });
      return;
    }
    rows.push({
      line: i + 1,
      name: parsed.name,
      setCode: parsed.setCode,
      collectorNumber: parsed.collectorNumber,
      quantity: parsed.quantity,
      finish: parsed.finish,
      condition: 'NM',
      language: 'en',
    });
  });
  return { format: 'text', rows, issues };
}

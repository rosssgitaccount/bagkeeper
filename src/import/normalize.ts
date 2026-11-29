import type { Condition, Finish } from '../db/types';

/** Maps condition strings from ManaBox, Moxfield, Delver and free text to NM/LP/MP/HP/DMG. */
export function mapCondition(raw: string | undefined | null): Condition {
  const s = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return 'NM';
  switch (s) {
    case 'nm':
    case 'm':
    case 'mt':
    case 'mint':
    case 'near_mint':
    case 'nearmint':
      return 'NM';
    case 'lp':
    case 'ex':
    case 'sp':
    case 'excellent':
    case 'lightly_played':
    case 'light_played':
    case 'slightly_played':
      return 'LP';
    case 'mp':
    case 'gd':
    case 'good':
    case 'moderately_played':
    case 'played':
    case 'pl':
      return s === 'played' || s === 'pl' ? 'HP' : 'MP';
    case 'hp':
    case 'heavily_played':
    case 'heavy_played':
      return 'HP';
    case 'dmg':
    case 'd':
    case 'po':
    case 'poor':
    case 'damaged':
      return 'DMG';
  }
  if (s.includes('mint')) return 'NM';
  if (s.includes('light')) return 'LP';
  if (s.includes('moderate')) return 'MP';
  if (s.includes('heav')) return 'HP';
  if (s.includes('damag') || s.includes('poor')) return 'DMG';
  return 'NM';
}

/** Maps foil column values ("normal", "foil", "etched", "true", "yes", "1", "") to a finish. */
export function mapFinish(raw: string | undefined | null): Finish {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'nonfoil';
  if (s.includes('etched')) return 'etched';
  if (['normal', 'nonfoil', 'non-foil', 'non foil', 'no', 'false', '0', 'regular'].includes(s)) return 'nonfoil';
  if (s === 'foil' || s === 'true' || s === 'yes' || s === '1' || s === 'y' || s.includes('foil')) return 'foil';
  return 'nonfoil';
}

const LANGUAGES: Record<string, string> = {
  english: 'en',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  'portuguese (brazil)': 'pt',
  japanese: 'ja',
  korean: 'ko',
  russian: 'ru',
  'simplified chinese': 'zhs',
  'chinese simplified': 'zhs',
  'chinese (simplified)': 'zhs',
  'traditional chinese': 'zht',
  'chinese traditional': 'zht',
  'chinese (traditional)': 'zht',
  hebrew: 'he',
  latin: 'la',
  'ancient greek': 'grc',
  arabic: 'ar',
  sanskrit: 'sa',
  phyrexian: 'ph',
  zh_cn: 'zhs',
  'zh-cn': 'zhs',
  zh_tw: 'zht',
  'zh-tw': 'zht',
  cs: 'zhs',
  ct: 'zht',
  jp: 'ja',
  kr: 'ko',
  sp: 'es',
};

export const KNOWN_LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt', 'ja', 'ko', 'ru', 'zhs', 'zht', 'he', 'la', 'grc', 'ar', 'sa', 'ph'];

export function mapLanguage(raw: string | undefined | null): string {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'en';
  if (LANGUAGES[s]) return LANGUAGES[s];
  if (KNOWN_LANGS.includes(s)) return s;
  return 'en';
}

export function parseQuantity(raw: string | undefined | null, fallback = 1): number {
  const s = (raw ?? '').trim().replace(/x$/i, '');
  if (!s) return fallback;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function parsePrice(raw: string | undefined | null): number | undefined {
  const s = (raw ?? '').trim().replace(/[^0-9.,-]/g, '').replace(',', '.');
  if (!s) return undefined;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

export function parseTags(raw: string | undefined | null): string[] | undefined {
  const s = (raw ?? '').trim();
  if (!s) return undefined;
  const tags = s
    .split(/[,;|]/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return tags.length ? tags : undefined;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function cleanScryfallId(raw: string | undefined | null): string | undefined {
  const s = (raw ?? '').trim().toLowerCase();
  return UUID_RE.test(s) ? s : undefined;
}

/** Normalizes a CSV header for alias matching ("Collector's number" -> "collectorsnumber"). */
export function headerKey(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

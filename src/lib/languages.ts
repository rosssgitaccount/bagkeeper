// Card languages: Scryfall codes, with names and the short tags printed on the app's badges.

export interface LanguageInfo {
  code: string;
  name: string;
  /** Short tag shown on badges and buttons (JP rather than Scryfall's "ja"). */
  short: string;
}

/** Languages Magic cards are commonly printed in, in the order the buttons show them. */
export const COMMON_LANGUAGES: LanguageInfo[] = [
  { code: 'en', name: 'English', short: 'EN' },
  { code: 'ja', name: 'Japanese', short: 'JP' },
  { code: 'de', name: 'German', short: 'DE' },
  { code: 'fr', name: 'French', short: 'FR' },
  { code: 'it', name: 'Italian', short: 'IT' },
  { code: 'es', name: 'Spanish', short: 'ES' },
  { code: 'pt', name: 'Portuguese', short: 'PT' },
  { code: 'ko', name: 'Korean', short: 'KO' },
  { code: 'ru', name: 'Russian', short: 'RU' },
  { code: 'zhs', name: 'Chinese (Simplified)', short: 'CS' },
  { code: 'zht', name: 'Chinese (Traditional)', short: 'CT' },
];

/** Rare languages (special printings), offered in a "More" list. */
export const RARE_LANGUAGES: LanguageInfo[] = [
  { code: 'he', name: 'Hebrew', short: 'HE' },
  { code: 'la', name: 'Latin', short: 'LA' },
  { code: 'grc', name: 'Ancient Greek', short: 'GRC' },
  { code: 'ar', name: 'Arabic', short: 'AR' },
  { code: 'sa', name: 'Sanskrit', short: 'SA' },
  { code: 'ph', name: 'Phyrexian', short: 'PH' },
];

export const ALL_LANGUAGES: LanguageInfo[] = [...COMMON_LANGUAGES, ...RARE_LANGUAGES];

const BY_CODE = new Map(ALL_LANGUAGES.map((l) => [l.code, l]));

export function languageName(code: string): string {
  return BY_CODE.get(code)?.name ?? code;
}

export function languageShort(code: string): string {
  return BY_CODE.get(code)?.short ?? code.toUpperCase();
}

/** The language all these copies share (e.g. every copy of a printing is French), or undefined when they differ. */
export function sharedLanguage(copies: { entry: { language: string } }[]): string | undefined {
  const langs = new Set(copies.map((c) => c.entry.language || 'en'));
  return langs.size === 1 ? [...langs][0] : undefined;
}

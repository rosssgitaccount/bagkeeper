/** Lowercase, strip diacritics and punctuation, collapse whitespace. Used for name matching. */
export function normalizeName(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9/ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Front face of a "A // B" name. */
export function frontFace(name: string): string {
  const i = name.indexOf('//');
  return i >= 0 ? name.slice(0, i).trim() : name.trim();
}

/** Key used to match decklist names to collection names (front face, normalized). */
export function nameKey(name: string): string {
  return normalizeName(frontFace(name).replace(/\s*\/\s*$/, ''));
}

export function pluralize(n: number, word: string, plural = `${word}s`): string {
  return `${n} ${n === 1 ? word : plural}`;
}

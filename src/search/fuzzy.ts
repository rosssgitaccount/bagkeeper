/** Damerau-Levenshtein (optimal string alignment) distance with an early-exit bound. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (!la) return lb;
  if (!lb) return la;
  let prev2 = new Array<number>(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array<number>(lb + 1).fill(0);
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[lb];
}

/** Allowed typos for a word of a given length. */
export function typoBudget(word: string): number {
  if (word.length <= 3) return 0;
  if (word.length <= 6) return 1;
  return 2;
}

/**
 * Vocabulary of name tokens in the collection. A query word that appears (as a substring) in some
 * token matches by substring; otherwise it is expanded to tokens within its typo budget.
 */
export class NameVocabulary {
  private readonly tokens: string[];

  constructor(names: Iterable<string>) {
    const set = new Set<string>();
    for (const n of names) for (const t of n.split(' ')) if (t) set.add(t);
    this.tokens = [...set];
  }

  /** Returns null if the word matches by substring somewhere, else the set of fuzzy-equivalent tokens. */
  expand(word: string): Set<string> | null {
    for (const t of this.tokens) if (t.includes(word)) return null;
    const budget = typoBudget(word);
    const out = new Set<string>();
    if (!budget) return out;
    for (const t of this.tokens) {
      // also allow the word to be a typo'd prefix of a longer token ("lightnin" -> "lightning")
      const candidate = t.length > word.length + budget ? t.slice(0, word.length) : t;
      if (editDistance(word, candidate, budget) <= budget) out.add(t);
    }
    return out;
  }
}

// Scryfall-style query syntax subset, parsed into an AST and compiled into a predicate.

export type Op = ':' | '=' | '!=' | '<' | '<=' | '>' | '>=';

export type QueryNode =
  | { kind: 'and'; items: QueryNode[] }
  | { kind: 'or'; items: QueryNode[] }
  | { kind: 'not'; item: QueryNode }
  | { kind: 'term'; field: string; op: Op; value: string }
  | { kind: 'name'; value: string; exact: boolean }
  | { kind: 'all' };

export interface ParsedQuery {
  ast: QueryNode;
  errors: string[];
  /** Bare name words (used for relevance ranking). */
  nameText: string;
}

type Token =
  | { t: 'lparen' }
  | { t: 'rparen' }
  | { t: 'or' }
  | { t: 'and' }
  | { t: 'neg' }
  | { t: 'word'; raw: string; quoted: boolean; exact: boolean };

const FIELD_ALIASES: Record<string, string> = {
  c: 'c',
  color: 'c',
  colors: 'c',
  id: 'id',
  identity: 'id',
  ci: 'id',
  t: 't',
  type: 't',
  o: 'o',
  oracle: 'o',
  cmc: 'cmc',
  mv: 'cmc',
  manavalue: 'cmc',
  r: 'r',
  rarity: 'r',
  s: 's',
  set: 's',
  e: 's',
  edition: 's',
  is: 'is',
  not: 'not',
  tag: 'tag',
  tags: 'tag',
  bag: 'bag',
  box: 'box',
  row: 'row',
  price: 'usd',
  usd: 'usd',
  eur: 'eur',
  lang: 'lang',
  language: 'lang',
  cond: 'cond',
  condition: 'cond',
  name: 'name',
  n: 'name',
  qty: 'qty',
  quantity: 'qty',
  f: 'f',
  format: 'f',
  legal: 'f',
  loc: 'loc',
  location: 'loc',
  cn: 'cn',
  number: 'cn',
};

export const KNOWN_FIELDS = new Set(Object.values(FIELD_ALIASES));

const TERM_RE = /^([a-zA-Z]+)(!=|<=|>=|:|=|<|>)(.*)$/s;

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ t: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ t: 'rparen' });
      i++;
      continue;
    }
    if (ch === '-' && i + 1 < n && !/\s/.test(input[i + 1])) {
      // "-" only negates at the start of a token
      const prev = tokens[tokens.length - 1];
      if (!prev || prev.t !== 'word' || /\s|\(/.test(input[i - 1] ?? ' ')) {
        tokens.push({ t: 'neg' });
        i++;
        continue;
      }
    }
    // read a word, honoring quotes anywhere in it (t:"legendary creature")
    let raw = '';
    let quoted = false;
    let exact = false;
    if (ch === '!' && input[i + 1] !== '=') {
      exact = true;
      i++;
    }
    while (i < n && !/\s/.test(input[i]) && input[i] !== ')' && !(input[i] === '(' && raw === '')) {
      if (input[i] === '"' || input[i] === "'") {
        const q = input[i];
        const end = input.indexOf(q, i + 1);
        const stop = end === -1 ? n : end;
        raw += input.slice(i + 1, stop);
        quoted = true;
        i = end === -1 ? n : end + 1;
      } else {
        raw += input[i];
        i++;
      }
    }
    if (!raw && !quoted) {
      i++;
      continue;
    }
    if (!quoted && /^or$/i.test(raw)) tokens.push({ t: 'or' });
    else if (!quoted && /^and$/i.test(raw)) tokens.push({ t: 'and' });
    else tokens.push({ t: 'word', raw, quoted, exact });
  }
  return tokens;
}

export function parseQuery(input: string): ParsedQuery {
  const tokens = tokenize(input);
  const errors: string[] = [];
  const nameWords: string[] = [];
  let pos = 0;

  const peek = () => tokens[pos];

  function parseOr(): QueryNode {
    const items: QueryNode[] = [parseAnd()];
    while (peek()?.t === 'or') {
      pos++;
      items.push(parseAnd());
    }
    return items.length === 1 ? items[0] : { kind: 'or', items };
  }

  function parseAnd(): QueryNode {
    const items: QueryNode[] = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (tok.t === 'or' || tok.t === 'rparen') break;
      if (tok.t === 'and') {
        pos++;
        continue;
      }
      const node = parseUnary();
      if (node) items.push(node);
    }
    if (!items.length) return { kind: 'all' };
    return items.length === 1 ? items[0] : { kind: 'and', items };
  }

  function parseUnary(): QueryNode | null {
    const tok = tokens[pos++];
    if (!tok) return null;
    if (tok.t === 'neg') {
      const inner = parseUnary();
      return inner ? { kind: 'not', item: inner } : null;
    }
    if (tok.t === 'lparen') {
      const inner = parseOr();
      if (peek()?.t === 'rparen') pos++;
      else errors.push('Missing closing parenthesis');
      return inner;
    }
    if (tok.t === 'rparen') {
      errors.push('Unexpected ")"');
      return null;
    }
    if (tok.t !== 'word') return null;
    if (!tok.quoted || tok.raw.includes(':') || /[<>=]/.test(tok.raw)) {
      const m = tok.quoted && !TERM_RE.test(tok.raw) ? null : tok.raw.match(TERM_RE);
      if (m && !tok.exact) {
        const field = FIELD_ALIASES[m[1].toLowerCase()];
        if (field) {
          const value = m[3].trim();
          if (!value) {
            errors.push(`Missing value for ${m[1]}${m[2]}`);
            return { kind: 'all' };
          }
          return { kind: 'term', field, op: m[2] as Op, value };
        }
        errors.push(`Unknown filter "${m[1]}${m[2]}"`);
        return { kind: 'all' };
      }
    }
    nameWords.push(tok.raw);
    return { kind: 'name', value: tok.raw, exact: tok.exact };
  }

  let ast: QueryNode = { kind: 'all' };
  if (tokens.length) {
    ast = parseOr();
    while (pos < tokens.length) {
      // stray ")" etc.
      pos++;
      errors.push('Unexpected ")"');
      const rest = parseOr();
      ast = { kind: 'and', items: [ast, rest] };
    }
  }
  return { ast, errors, nameText: nameWords.join(' ') };
}

/** Pretty-print an AST (handy for tests and debugging). */
export function astToString(node: QueryNode): string {
  switch (node.kind) {
    case 'all':
      return '*';
    case 'name':
      return node.exact ? `!"${node.value}"` : `name("${node.value}")`;
    case 'term':
      return `${node.field}${node.op}${node.value}`;
    case 'not':
      return `-${astToString(node.item)}`;
    case 'and':
      return `(${node.items.map(astToString).join(' AND ')})`;
    case 'or':
      return `(${node.items.map(astToString).join(' OR ')})`;
  }
}

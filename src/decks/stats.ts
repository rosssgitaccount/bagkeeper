// A deck's shape while you build it: count against the format's size, mana curve, colors, and the
// format's rules (Commander: one of each card, inside the commander's colors; banned cards).
import type { CachedCard } from '../db/types';
import { frontFace, nameKey } from '../lib/text';
import { isBasicLand } from '../pull/match';

export interface DeckRow {
  card?: CachedCard;
  quantity: number;
  /** Planned, not pulled into the deck yet. */
  planned: boolean;
}

export interface DeckStats {
  total: number;
  planned: number;
  /** The format's deck size (Commander 100, constructed 60), if it has one. */
  target?: number;
  /** Exact size (Commander) or a minimum (60-card formats). */
  exact: boolean;
  lands: number;
  /** Non-land cards by mana value 0…6 and 7+: [in the deck, planned]. */
  curve: [number, number][];
  /** Average mana value of the non-land cards. */
  avgMv: number;
  /** Non-land cards by color (W U B R G, M for multicolor, C for colorless). */
  colors: Record<string, number>;
  /** Rule problems, in words. */
  warnings: string[];
}

const SIZE: Record<string, { n: number; exact: boolean }> = {
  Commander: { n: 100, exact: true },
  Standard: { n: 60, exact: false },
  Pioneer: { n: 60, exact: false },
  Modern: { n: 60, exact: false },
  Legacy: { n: 60, exact: false },
  Vintage: { n: 60, exact: false },
  Pauper: { n: 60, exact: false },
  Brawl: { n: 60, exact: true },
};

/** Scryfall's legality key for a format name. */
const LEGALITY: Record<string, string> = { Commander: 'commander', Standard: 'standard', Pioneer: 'pioneer', Modern: 'modern', Legacy: 'legacy', Vintage: 'vintage', Pauper: 'pauper', Brawl: 'standardbrawl' };

const isLand = (c: CachedCard | undefined) => /\bLand\b/.test(c?.card_faces?.[0]?.type_line ?? c?.type_line ?? '');
/** "A deck can have any number of cards named …" (Relentless Rats, Persistent Petitioners, …). */
const anyNumber = (c: CachedCard | undefined) => /any number of cards named/i.test(c?.oracle_text ?? c?.card_faces?.map((f) => f.oracle_text ?? '').join('\n') ?? '');

export function deckStats(rows: DeckRow[], format: string | undefined, commanders: string[] = []): DeckStats {
  const size = format ? SIZE[format] : undefined;
  const curve: [number, number][] = Array.from({ length: 8 }, () => [0, 0]);
  const colors: Record<string, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, M: 0, C: 0 };
  let total = 0;
  let planned = 0;
  let lands = 0;
  let mvSum = 0;
  let spells = 0;
  const byName = new Map<string, { name: string; n: number; card?: CachedCard }>();
  for (const r of rows) {
    if (r.quantity <= 0) continue;
    total += r.quantity;
    if (r.planned) planned += r.quantity;
    const name = r.card?.name ?? '';
    if (name) {
      const k = nameKey(name);
      const g = byName.get(k) ?? { name: frontFace(name), n: 0, card: r.card };
      g.n += r.quantity;
      byName.set(k, g);
    }
    if (isLand(r.card)) {
      lands += r.quantity;
      continue;
    }
    if (!r.card) continue;
    const mv = Math.max(0, Math.round(r.card.cmc ?? 0));
    curve[Math.min(7, mv)][r.planned ? 1 : 0] += r.quantity;
    mvSum += mv * r.quantity;
    spells += r.quantity;
    // Double-faced cards keep their colors on the faces; their color identity is close enough here.
    const cs = r.card.colors?.length ? r.card.colors : r.card.card_faces?.length ? r.card.color_identity ?? [] : [];
    const key = cs.length > 1 ? 'M' : cs.length === 1 ? cs[0] : 'C';
    colors[key] = (colors[key] ?? 0) + r.quantity;
  }

  const warnings: string[] = [];
  if (size) {
    if (size.exact && total > size.n) warnings.push(`${total - size.n} card${total - size.n === 1 ? '' : 's'} too many for ${format} (${size.n}).`);
  }
  if (format === 'Commander' || format === 'Brawl') {
    const extra = [...byName.values()].filter((g) => g.n > 1 && !isBasicLand(g.name) && !anyNumber(g.card));
    if (extra.length) warnings.push(`More than one copy (${format} is one of each): ${extra.map((g) => `${g.n} ${g.name}`).join(', ')}.`);
    const cmd = commanders.map((c) => byName.get(nameKey(c))?.card).filter((c): c is CachedCard => !!c);
    if (cmd.length) {
      const identity = new Set(cmd.flatMap((c) => c.color_identity ?? []));
      const outside = [...byName.values()].filter((g) => g.card && (g.card.color_identity ?? []).some((x) => !identity.has(x)));
      if (outside.length) warnings.push(`Outside ${cmd.map((c) => frontFace(c.name)).join(' + ')}'s colors: ${outside.map((g) => g.name).join(', ')}.`);
    }
  }
  const legality = format ? LEGALITY[format] : undefined;
  if (legality) {
    const banned = [...byName.values()].filter((g) => g.card?.legalities && (g.card.legalities[legality] === 'banned' || g.card.legalities[legality] === 'not_legal'));
    if (banned.length) warnings.push(`Not legal in ${format}: ${banned.map((g) => g.name).join(', ')}.`);
  }
  return { total, planned, target: size?.n, exact: size?.exact ?? false, lands, curve, avgMv: spells ? mvSum / spells : 0, colors, warnings };
}

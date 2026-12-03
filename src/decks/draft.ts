// A simple cube draft: packs dealt from the cube, you pick, computer players pick for the other seats
// (the strongest card in their colors, card price standing in for power, or at random), packs pass
// left, right, left.

export interface DraftCard {
  /** Unique per copy in the draft. */
  key: string;
  scryfallId: string;
  name: string;
  colors: string[];
  typeLine: string;
  cmc: number;
  price: number;
  /** Planned for the cube but not in your collection yet. */
  planned?: boolean;
}

export type BotMode = 'smart' | 'random';

export interface DraftOptions {
  seats: number;
  packs: number;
  packSize: number;
  botMode: BotMode;
  /** Your seat is picked by the computer too (optionally forcing these colors). */
  autoYou?: boolean;
  forceColors?: string[];
}

export interface DraftState {
  options: DraftOptions;
  /** 0-based pack round. */
  round: number;
  /** Picks made this round. */
  pick: number;
  /** The pack each seat is holding now (seat 0 is you). */
  holding: DraftCard[][];
  /** Packs still to open: [round][seat]. */
  unopened: DraftCard[][][];
  pools: DraftCard[][];
  done: boolean;
}

export type Rng = () => number;

export function shuffle<T>(list: T[], rng: Rng): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Biggest pack size the cube allows for this many seats and packs (at most `wanted`). */
export function fitPackSize(cubeSize: number, seats: number, packs: number, wanted: number): number {
  return Math.max(0, Math.min(wanted, Math.floor(cubeSize / (seats * packs))));
}

/** A random pack from the cube. */
export function samplePack(cube: DraftCard[], size: number, rng: Rng = Math.random): DraftCard[] {
  return shuffle(cube, rng).slice(0, size);
}

export function startDraft(cube: DraftCard[], options: DraftOptions, rng: Rng = Math.random): DraftState {
  const packSize = fitPackSize(cube.length, options.seats, options.packs, options.packSize);
  const deck = shuffle(cube, rng);
  const unopened: DraftCard[][][] = [];
  let at = 0;
  for (let r = 0; r < options.packs; r++) {
    const round: DraftCard[][] = [];
    for (let s = 0; s < options.seats; s++) {
      round.push(deck.slice(at, at + packSize));
      at += packSize;
    }
    unopened.push(round);
  }
  const state: DraftState = { options: { ...options, packSize }, round: 0, pick: 0, holding: unopened.shift()!, unopened, pools: Array.from({ length: options.seats }, () => []), done: packSize === 0 };
  return options.autoYou ? finishDraft(state, rng) : state;
}

/** Colors a pool leans towards: its two most-picked colors (once it has a few cards). */
export function poolColors(pool: DraftCard[]): string[] {
  const count = new Map<string, number>();
  for (const c of pool) for (const col of c.colors) count.set(col, (count.get(col) ?? 0) + 1 / c.colors.length);
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c]) => c);
}

/** How much a computer player wants a card: power (from price) plus how well it fits its colors. */
function botScore(card: DraftCard, pool: DraftCard[], forced: string[] | undefined, rng: Rng): number {
  const power = Math.log10(1 + Math.max(0, card.price)) / 2; // $0 → 0, $9 → 0.5, $99 → 1
  const colors = forced?.length ? forced : pool.length >= 3 ? poolColors(pool) : [];
  let fit = 0;
  if (colors.length) {
    if (!card.colors.length) fit = 0.4;
    else {
      const off = card.colors.filter((c) => !colors.includes(c)).length;
      fit = off === 0 ? 0.8 : forced?.length ? -2 : -0.5 * off;
    }
  }
  return power + fit + rng() * 0.3;
}

export function botPick(pack: DraftCard[], pool: DraftCard[], mode: BotMode, rng: Rng, forced?: string[]): number {
  if (!pack.length) return -1;
  if (mode === 'random' && !forced?.length) return Math.floor(rng() * pack.length);
  let best = 0;
  let bestScore = -Infinity;
  pack.forEach((c, i) => {
    const s = botScore(c, pool, forced, rng);
    if (s > bestScore) {
      best = i;
      bestScore = s;
    }
  });
  return best;
}

/** You take card `index` from your pack; every other seat picks; packs pass on (or the next round opens). */
export function makePick(state: DraftState, index: number, rng: Rng = Math.random): DraftState {
  if (state.done) return state;
  const { seats, botMode } = state.options;
  const holding = state.holding.map((p) => [...p]);
  const pools = state.pools.map((p) => [...p]);
  for (let s = 0; s < seats; s++) {
    const pack = holding[s];
    if (!pack.length) continue;
    const i = s === 0 ? Math.max(0, Math.min(index, pack.length - 1)) : botPick(pack, pools[s], botMode, rng);
    pools[s].push(pack.splice(i, 1)[0]);
  }
  // Pass: left (to the next seat) in rounds 1 and 3, right in round 2.
  const dir = state.round % 2 === 0 ? 1 : -1;
  const passed = holding.map((_, s) => holding[(s - dir + seats) % seats]);
  let next: DraftState = { ...state, holding: passed, pools, pick: state.pick + 1 };
  if (passed.every((p) => p.length === 0)) {
    const unopened = state.unopened.map((r) => r.map((p) => [...p]));
    const round = unopened.shift();
    next = round ? { ...next, round: state.round + 1, pick: 0, holding: round, unopened } : { ...next, holding: passed, unopened, done: true };
  }
  return next;
}

/** The computer picks your seat too until the draft ends (forcing colors if set). */
export function finishDraft(state: DraftState, rng: Rng = Math.random): DraftState {
  let s = state;
  let guard = 10000;
  while (!s.done && guard-- > 0) {
    const pack = s.holding[0];
    const i = pack.length ? botPick(pack, s.pools[0], s.options.botMode === 'random' && !s.options.forceColors?.length ? 'smart' : s.options.botMode, rng, s.options.forceColors) : 0;
    s = makePick(s, i, rng);
  }
  return s;
}

/** Cube sections like CubeCobra: one color, multicolor, colorless, land. */
export const SECTIONS = ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Land'];
const COLOR_NAME: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

export function sectionOf(card: { colors: string[]; typeLine: string }): string {
  if (card.colors.length > 1) return 'Multicolor';
  if (card.colors.length === 1) return COLOR_NAME[card.colors[0]] ?? 'Colorless';
  return /Land/.test(card.typeLine) ? 'Land' : 'Colorless';
}

/** Cards in cube order: section, then mana value, then name. */
export function cubeOrder<T extends { colors: string[]; typeLine: string; cmc: number; name: string }>(cards: T[]): T[] {
  return [...cards].sort((a, b) => SECTIONS.indexOf(sectionOf(a)) - SECTIONS.indexOf(sectionOf(b)) || a.cmc - b.cmc || a.name.localeCompare(b.name));
}

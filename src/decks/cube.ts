// Cubes: decks with the Cube format, kept on their own page (Decks → Cubes).

/** Cubes are decks with the Cube format, kept on their own page. */
export const isCube = (d: { format?: string }) => d.format === 'Cube';
export const deckPath = (d: { id: string; format?: string }) => `${isCube(d) ? '/cubes' : '/my-decks'}/${d.id}`;

/** A CubeCobra link (cubecobra.com/cube/list/ID, /overview/ID, …) or a bare cube ID. */
export function cubeCobraId(input: string): string | null {
  const t = input.trim();
  const m = /cubecobra\.com\/cube\/(?:[a-z]+\/)*([A-Za-z0-9_-]+)/i.exec(t);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{2,}$/.test(t) && !/\s/.test(t) ? t : null;
}

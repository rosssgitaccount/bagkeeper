// "Start building it": a decklist from elsewhere (a deck idea, a precon) becomes a deck you're building.
// Every card is planned; nothing moves until you pull the deck out.
import { createDeck } from '../db/repo';
import type { PullList } from '../db/types';
import { resolveDecklist } from './resolve';

const FORMAT_NAMES = ['Commander', 'Standard', 'Pioneer', 'Modern', 'Legacy', 'Vintage', 'Pauper', 'Brawl'];

/** "commander" → "Commander" (the format names decks use), or undefined. */
export function formatName(id: string | undefined): string | undefined {
  return FORMAT_NAMES.find((f) => f.toLowerCase() === id?.toLowerCase());
}

export async function startBuilding(name: string, format: string | undefined, decklist: string, onProgress?: (done: number, total: number) => void): Promise<{ deck: PullList; unresolved: { quantity: number; name: string }[] }> {
  const r = await resolveDecklist(decklist, onProgress);
  const deck = await createDeck({ name, format, decklist, cards: r.cards, missing: r.unresolved, building: true });
  return { deck, unresolved: r.unresolved };
}

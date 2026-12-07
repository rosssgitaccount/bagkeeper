// Turns a pasted decklist into cards (same matching as text imports).
import { db } from '../db/db';
import type { DeckCardInput } from '../db/repo';
import { parseTextList } from '../import/text';
import { scryfall } from '../scryfall/client';
import { cacheScryfallCards, getSets, setCodeForName } from '../scryfall/cache';
import { resolveRows } from '../scryfall/resolver';

export interface ResolvedDecklist {
  cards: DeckCardInput[];
  /** Lines whose card couldn't be found. */
  unresolved: { quantity: number; name: string }[];
  /** Copies matched by name only (Scryfall's default printing). */
  guessed: number;
}

export async function resolveDecklist(text: string, onProgress?: (done: number, total: number) => void): Promise<ResolvedDecklist> {
  const parsed = parseTextList(text);
  const resolved = await resolveRows(parsed.rows, {
    client: scryfall,
    getCached: (ids) => db.cardCache.bulkGet(ids),
    getCachedByPrint: (set, cn) => db.cardCache.where('[set+collector_number]').equals([set, cn]).first(),
    store: cacheScryfallCards,
    setCodeForName: async (name) => setCodeForName(await getSets(), name),
    onProgress: (done, total) => onProgress?.(done, total),
  });
  const cards: DeckCardInput[] = [];
  const unresolved: { quantity: number; name: string }[] = [];
  let guessed = 0;
  for (const r of resolved) {
    if (!r.card) {
      unresolved.push({ quantity: r.row.quantity, name: r.row.name });
      continue;
    }
    if (r.printingGuessed) guessed += r.row.quantity;
    cards.push({
      quantity: r.row.quantity,
      anyPrinting: r.printingGuessed || undefined,
      fields: { scryfallId: r.card.id, finish: r.row.finish, condition: r.row.condition, language: r.row.language || 'en', tags: r.row.tags ?? [] },
    });
  }
  return { cards, unresolved, guessed };
}

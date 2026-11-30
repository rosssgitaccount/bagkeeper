// EDHREC commander pages: the cards decks with a commander play, with how often and how much more than usual.
import { nameKey } from '../lib/text';
import { edhrecSlug } from './popular';

export interface EdhrecCard {
  name: string;
  /** EDHREC's category ("Creatures", "Mana Artifacts", "High Synergy Cards", …). */
  category: string;
  /** Share of this commander's decks that play it (0..1). */
  inclusion: number;
  /** How much more this commander's decks play it than other decks with its colors (-1..1). */
  synergy: number;
  decks: number;
}

interface CardView {
  name?: string;
  synergy?: number;
  num_decks?: number;
  inclusion?: number;
  potential_decks?: number;
}

interface CommanderPage {
  container?: { json_dict?: { cardlists?: { header?: string; cardviews?: CardView[] }[] } };
}

/** Every recommended card on a commander page, once each (the first category it appears in wins). */
export function parseCommanderPage(json: CommanderPage): EdhrecCard[] {
  const out = new Map<string, EdhrecCard>();
  for (const list of json.container?.json_dict?.cardlists ?? []) {
    for (const v of list.cardviews ?? []) {
      if (!v.name) continue;
      const key = nameKey(v.name);
      if (out.has(key)) continue;
      const decks = v.num_decks ?? v.inclusion ?? 0;
      const potential = v.potential_decks ?? 0;
      out.set(key, { name: v.name, category: list.header ?? '', inclusion: potential > 0 ? decks / potential : 0, synergy: v.synergy ?? 0, decks });
    }
  }
  return [...out.values()];
}

/** EDHREC page name for one commander or a partner pair. */
export function commanderSlug(names: string[]): string {
  return names.map(edhrecSlug).filter(Boolean).sort().join('-');
}

const cache = new Map<string, Promise<EdhrecCard[] | null>>();

/** Recommended cards for a commander (null when EDHREC has no page for it). */
export function fetchCommanderCards(names: string[]): Promise<EdhrecCard[] | null> {
  const slug = commanderSlug(names);
  let p = cache.get(slug);
  if (!p) {
    p = fetch(`https://json.edhrec.com/pages/commanders/${slug}.json`)
      .then(async (res) => (res.ok ? parseCommanderPage((await res.json()) as CommanderPage) : null))
      .catch((err) => {
        cache.delete(slug);
        throw err;
      });
    cache.set(slug, p);
  }
  return p;
}

/** Ranking used for suggestions: how common the card is with this commander plus how specific to it. */
export function upgradeScore(c: EdhrecCard): number {
  return c.inclusion + Math.max(0, c.synergy);
}

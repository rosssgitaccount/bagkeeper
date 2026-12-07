// Popular decklists: the weekly snapshot built by scripts/fetch-decks.mjs (MTGGoldfish + EDHREC),
// plus live EDHREC look-ups for any commander. The last snapshot is kept on the device for offline use.
import { useEffect, useState } from 'react';
import { getMeta, setMeta } from '../db/db';
import { frontFace } from '../lib/text';

/** [quantity, card name] */
export type DeckCard = [number, string];

export interface PopularDeck {
  id: string;
  name: string;
  url: string;
  /** Metagame share in percent (MTGGoldfish). */
  share?: number;
  /** Decks in the sample (MTGGoldfish) or decks built with this commander (EDHREC). */
  count?: number;
  /** Paper price of the whole deck in USD, per MTGGoldfish. */
  price?: number;
  /** When the sample list was played (YYYY-MM-DD, MTGGoldfish). */
  date?: string;
  commander?: string[];
  main: DeckCard[];
  side: DeckCard[];
}

export interface DeckFormat {
  id: string;
  name: string;
  source: string;
  sourceUrl: string;
  fetchedAt: number;
  decks: PopularDeck[];
}

export interface PopularDecks {
  fetchedAt: number;
  formats: DeckFormat[];
  /** Cheapest paper price (USD) of each card in the lists, keyed by the name as the lists write it. */
  prices?: Record<string, number>;
}

const META_KEY = 'popularDecks';
let session: Promise<PopularDecks | null> | null = null;

async function fetchSnapshot(): Promise<PopularDecks | null> {
  const res = await fetch(`${import.meta.env.BASE_URL}decks/popular.json`, { cache: 'no-cache' });
  if (!res.ok) return null;
  const data = (await res.json()) as PopularDecks;
  if (!Array.isArray(data?.formats)) return null;
  await setMeta(META_KEY, data);
  return data;
}

/** The deck snapshot: the copy saved on this device straight away, then the published one (once per session). */
export function usePopularDecks(): { data: PopularDecks | null; loading: boolean; failed: boolean } {
  const [data, setData] = useState<PopularDecks | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void getMeta<PopularDecks | null>(META_KEY, null).then((cached) => alive && cached && setData((d) => d ?? cached));
    session ??= fetchSnapshot().catch(() => null);
    void session.then((fresh) => {
      if (!alive) return;
      if (fresh) setData(fresh);
      else {
        setFailed(true);
        session = null; // try again next time
      }
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);
  return { data, loading, failed };
}

/** EDHREC's page name for a commander: "Atraxa, Praetors' Voice" → "atraxa-praetors-voice". */
export function edhrecSlug(name: string): string {
  return frontFace(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-');
}

interface EdhrecAverage {
  deck?: { commander?: string[]; cards?: Record<string, [string, number][]> };
  container?: { json_dict?: { card?: { name?: string; num_decks?: number } } };
}

export function parseEdhrecAverage(slug: string, json: EdhrecAverage): PopularDeck | null {
  const cards = json.deck?.cards;
  if (!cards) return null;
  const main: DeckCard[] = [];
  for (const list of Object.values(cards)) for (const [name, qty] of list) main.push([qty, name]);
  if (!main.length) return null;
  const commander = (json.deck?.commander ?? []).filter(Boolean);
  return {
    id: slug,
    name: commander.join(' + ') || json.container?.json_dict?.card?.name || slug,
    url: `https://edhrec.com/average-decks/${slug}`,
    count: json.container?.json_dict?.card?.num_decks,
    commander,
    main,
    side: [],
  };
}

const live = new Map<string, Promise<PopularDeck | null>>();

/** Live EDHREC average deck for any commander (null when EDHREC has no page for it). */
export function fetchEdhrecDeck(slug: string): Promise<PopularDeck | null> {
  let p = live.get(slug);
  if (!p) {
    p = fetch(`https://json.edhrec.com/pages/average-decks/${slug}.json`)
      .then(async (res) => (res.ok ? parseEdhrecAverage(slug, (await res.json()) as EdhrecAverage) : null))
      .catch((err) => {
        live.delete(slug);
        throw err;
      });
    live.set(slug, p);
  }
  return p;
}

/** Plain text decklist (Commander / Deck / Sideboard sections) for pull lists and copying. */
export function deckToText(deck: Pick<PopularDeck, 'commander' | 'main' | 'side'>, opts: { sideboard: boolean } = { sideboard: true }): string {
  const parts: string[] = [];
  if (deck.commander?.length) parts.push(['Commander', ...deck.commander.map((n) => `1 ${n}`)].join('\n'));
  parts.push(['Deck', ...deck.main.map(([q, n]) => `${q} ${n}`)].join('\n'));
  if (opts.sideboard && deck.side.length) parts.push(['Sideboard', ...deck.side.map(([q, n]) => `${q} ${n}`)].join('\n'));
  return parts.join('\n\n');
}

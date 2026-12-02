// Pictures of a printing in another language (Japanese, German, …). Scryfall has a separate card for
// each language of a printing (/cards/{set}/{number}/{lang}); we look it up once, keep its image links
// on this device, and fall back to the English picture when that language doesn't exist (or has no
// scan yet).
import { useEffect, useState } from 'react';
import { getMeta, setMeta } from '../db/db';
import type { CachedCard, ImageUris } from '../db/types';
import { scryfall } from './client';
import type { ScryfallCard } from './types';

export interface LocalizedImages {
  /** Front (or only) face. */
  front?: ImageUris;
  /** Per face, for double-faced cards. */
  faces?: (ImageUris | undefined)[];
  /** Printed name in that language, when Scryfall has it. */
  printedName?: string;
}

interface Stored {
  at: number;
  images: LocalizedImages | null;
}

/** Try again after this long when a language wasn't found (Scryfall adds scans over time). */
const RETRY_MISSING_MS = 14 * 24 * 60 * 60 * 1000;

const memory = new Map<string, LocalizedImages | null>();
const pending = new Map<string, Promise<LocalizedImages | null>>();

export function localizedKey(card: Pick<CachedCard, 'set' | 'collector_number'>, lang: string): string {
  return `locimg:${card.set.toLowerCase()}:${card.collector_number}:${lang}`;
}

function pick(c: ScryfallCard): LocalizedImages | null {
  const status = (c as { image_status?: string }).image_status;
  if (status === 'missing' || status === 'placeholder') return null;
  const faces = c.card_faces?.map((f) => f.image_uris);
  const front = c.image_uris ?? faces?.[0];
  if (!front) return null;
  return { front, faces: faces?.some(Boolean) ? faces : undefined, printedName: (c as { printed_name?: string }).printed_name };
}

/** The pictures of this printing in `lang`, or null when Scryfall doesn't have them. */
export async function localizedImages(card: Pick<CachedCard, 'set' | 'collector_number'>, lang: string): Promise<LocalizedImages | null> {
  const key = localizedKey(card, lang);
  if (memory.has(key)) return memory.get(key)!;
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const job = (async () => {
    const stored = await getMeta<Stored | null>(key, null);
    if (stored && (stored.images || Date.now() - stored.at < RETRY_MISSING_MS)) return stored.images;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return stored?.images ?? null;
    try {
      const found = await scryfall.request<ScryfallCard>(`/cards/${encodeURIComponent(card.set.toLowerCase())}/${encodeURIComponent(card.collector_number)}/${encodeURIComponent(lang)}`, {}, { allow404: true });
      const images = found ? pick(found) : null;
      await setMeta(key, { at: Date.now(), images } satisfies Stored);
      return images;
    } catch {
      return null; // offline or rate-limited: try again next time
    }
  })();
  pending.set(key, job);
  const result = await job;
  pending.delete(key);
  memory.set(key, result);
  return result;
}

/**
 * Localized pictures for a card in a language other than English: undefined while looking it up, null
 * when Scryfall has none for that printing (or for English).
 */
export function useLocalizedImages(card: Pick<CachedCard, 'set' | 'collector_number'> | undefined, lang: string | undefined): LocalizedImages | null | undefined {
  const wanted = card && lang && lang !== 'en' ? localizedKey(card, lang) : null;
  const [state, setState] = useState<{ key: string | null; images: LocalizedImages | null | undefined }>(() => ({ key: wanted, images: wanted ? memory.get(wanted) : null }));
  useEffect(() => {
    if (!wanted || !card || !lang) return;
    if (memory.has(wanted)) {
      setState({ key: wanted, images: memory.get(wanted)! });
      return;
    }
    let alive = true;
    void localizedImages(card, lang).then((images) => alive && setState({ key: wanted, images }));
    return () => {
      alive = false;
    };
    // card identity is captured by `wanted`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  if (!wanted) return null;
  return state.key === wanted ? state.images : memory.get(wanted);
}

import { useState } from 'react';
import type { CachedCard } from '../db/types';
import { ManaCost } from './ManaCost';
import { useLocalizedImages } from '../scryfall/localized';

/**
 * Lazy-loaded Scryfall image with a styled text placeholder (name, mana cost, type) shown while
 * loading, when offline, or when the image is missing. With `lang` (e.g. "ja"), shows that language's
 * printing when Scryfall has a picture of it, otherwise the English one.
 */
export function CardImage({
  card,
  size = 'small',
  face = 0,
  className = '',
  name,
  eager,
  lang,
}: {
  card?: CachedCard;
  /** 'large' is Scryfall's bigger picture, for blowing a card up. */
  size?: 'small' | 'normal' | 'large';
  face?: number;
  className?: string;
  name?: string;
  eager?: boolean;
  /** Card language (Scryfall code). Anything but English shows that language's picture when there is one. */
  lang?: string;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | undefined>();
  const [failedSrc, setFailedSrc] = useState<string | undefined>();
  const faceData = card?.card_faces?.[face];
  const localized = useLocalizedImages(card, lang);
  const englishUris = (face > 0 ? faceData?.image_uris : undefined) ?? card?.image_uris ?? card?.card_faces?.[0]?.image_uris;
  const uris = (localized && (face > 0 ? localized.faces?.[face] : localized.front)) || englishUris;
  const src = size === 'large' ? (uris?.normal?.replace('/normal/', '/large/') ?? uris?.small) : (uris?.[size] ?? uris?.normal ?? uris?.small);
  const title = faceData?.name ?? card?.name ?? name ?? 'Unknown card';
  const cost = faceData?.mana_cost ?? card?.mana_cost;
  const type = faceData?.type_line ?? card?.type_line;
  const loaded = Boolean(src) && loadedSrc === src;
  const failed = Boolean(src) && failedSrc === src;
  return (
    <div className={`relative aspect-[488/680] overflow-hidden rounded-[4.75%] bg-raised ${className}`}>
      {(!loaded || failed || !src) && (
        <div className="absolute inset-0 flex flex-col gap-1 border border-line/70 bg-gradient-to-b from-raised to-surface p-2 text-left">
          <div className="flex items-start justify-between gap-1">
            <span className="line-clamp-3 text-[11px] font-semibold leading-tight">{title}</span>
            {cost && <ManaCost cost={cost} small />}
          </div>
          <div className="mt-auto line-clamp-2 text-[10px] leading-tight text-muted">{type}</div>
        </div>
      )}
      {/* A big picture shows the usual one (usually already loaded) until it arrives. */}
      {size === 'large' && uris?.normal && !loaded && <img src={uris.normal} alt="" crossOrigin="anonymous" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" />}
      {src && !failed && (
        <img
          src={src}
          alt={title}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  );
}

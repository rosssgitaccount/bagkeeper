import type { CachedCard } from '../db/types';

/** How a printing looks, in words: "Old border", "Borderless · Showcase", … ('' for a regular modern card). */
export function printingLooks(card: CachedCard | undefined): string {
  if (!card) return '';
  const out: string[] = [];
  if (card.frame === '1993' || card.frame === '1997') out.push('Old border');
  if (card.frame === 'future') out.push('Future frame');
  if (card.border_color === 'borderless') out.push('Borderless');
  if (card.border_color === 'white') out.push('White border');
  if (card.border_color === 'gold') out.push('Gold border');
  const fx = card.frame_effects ?? [];
  if (fx.includes('showcase')) out.push('Showcase');
  if (fx.includes('extendedart')) out.push('Extended art');
  if (fx.includes('inverted')) out.push('Inverted');
  if (card.full_art) out.push('Full art');
  return out.join(' · ');
}

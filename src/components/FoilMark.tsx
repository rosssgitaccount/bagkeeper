import type { Finish } from '../db/types';

/** A small rainbow "Foil" / "Etched" tag. Renders nothing for non-foil cards. */
export function FoilMark({ finish, className = '' }: { finish: Finish; className?: string }) {
  if (finish === 'nonfoil') return null;
  const label = finish === 'etched' ? 'Etched' : 'Foil';
  return (
    <span
      className={`foil-mark inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[10px] font-bold uppercase leading-tight tracking-wide text-black ${className}`}
      title={finish === 'etched' ? 'Etched foil' : 'Foil'}
      aria-label={finish === 'etched' ? 'Etched foil' : 'Foil'}
    >
      <span aria-hidden="true">✦</span>
      {label}
    </span>
  );
}

const PIP: Record<string, string> = {
  W: 'bg-mana-w text-black',
  U: 'bg-mana-u text-white',
  B: 'bg-mana-b text-white',
  R: 'bg-mana-r text-white',
  G: 'bg-mana-g text-white',
  C: 'bg-mana-c text-black',
};

/** Renders a mana cost like "{2}{R}{R}" as small offline-friendly pips. */
export function ManaCost({ cost, small }: { cost?: string; small?: boolean }) {
  if (!cost) return null;
  const parts = cost.split('//').map((p) => p.match(/\{[^}]+\}/g) ?? []);
  const size = small ? 'h-3.5 w-3.5 text-[8px]' : 'h-[18px] w-[18px] text-[10px]';
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center gap-0.5" aria-label={`Mana cost ${cost}`}>
      {parts.map((symbols, fi) => (
        <span key={fi} className="inline-flex items-center gap-0.5">
          {fi > 0 && <span className="px-0.5 text-muted">//</span>}
          {symbols.map((sym, i) => {
            const s = sym.slice(1, -1).toUpperCase();
            const color = s.length === 1 ? PIP[s] : s.includes('/') ? 'bg-mana-m text-black' : undefined;
            return (
              <span key={i} className={`inline-flex items-center justify-center rounded-full font-bold leading-none ${size} ${color ?? 'bg-mana-c text-black'}`}>
                {s.replace('/', '')}
              </span>
            );
          })}
        </span>
      ))}
    </span>
  );
}

const DOT: Record<string, string> = { W: 'bg-mana-w', U: 'bg-mana-u', B: 'bg-mana-b', R: 'bg-mana-r', G: 'bg-mana-g', C: 'bg-mana-c', M: 'bg-mana-m' };

export function ColorDot({ color, size = 10 }: { color: string; size?: number }) {
  return <span className={`inline-block shrink-0 rounded-full ring-1 ring-black/30 ${DOT[color] ?? 'bg-mana-c'}`} style={{ width: size, height: size }} aria-hidden="true" />;
}

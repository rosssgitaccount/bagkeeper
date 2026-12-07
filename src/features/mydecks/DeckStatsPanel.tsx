import { useMemo } from 'react';
import { deckStats, type DeckRow } from '../../decks/stats';

const COLOR_LABEL: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', M: 'Multicolor', C: 'Colorless' };
const COLOR_DOT: Record<string, string> = { W: '#f3eecb', U: '#3b82c4', B: '#6b6470', R: '#d9583b', G: '#3f9a5a', M: '#d4a64a', C: '#a3a3a3' };

/** The deck as it stands with its plan: size against the format, mana curve, colors, rule problems. */
export function DeckStatsPanel({ rows, format, commanders }: { rows: DeckRow[]; format?: string; commanders: string[] }) {
  const s = useMemo(() => deckStats(rows, format, commanders), [rows, format, commanders]);
  if (!s.total) return null;
  const peak = Math.max(1, ...s.curve.map(([a, b]) => a + b));
  const colors = Object.entries(s.colors).filter(([, n]) => n > 0);
  const left = s.target ? s.target - s.total : 0;
  return (
    <section className="card mb-3 p-3" aria-label="Deck stats">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <span>
          <b className="tabular-nums">{s.total}</b>
          {s.target ? <span className="text-muted"> / {s.target}{s.exact ? '' : '+'}</span> : null} cards
          {s.planned > 0 && <span className="text-muted"> (with {s.planned} planned)</span>}
        </span>
        {s.target && left > 0 && <span className="text-muted">{left} to go</span>}
        <span className="text-muted">
          {s.lands} land{s.lands === 1 ? '' : 's'} · average mana value {s.avgMv.toFixed(2)}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-6">
        <div>
          <div className="flex h-16 items-end gap-1" role="img" aria-label={`Mana curve: ${s.curve.map(([a, b], i) => `${i === 7 ? '7+' : i}: ${a + b}`).join(', ')}`}>
            {s.curve.map(([inDeck, planned], i) => (
              <div key={i} className="flex w-6 flex-col items-center justify-end" title={`Mana value ${i === 7 ? '7+' : i}: ${inDeck} in the deck${planned ? `, ${planned} planned` : ''}`}>
                <span className="text-[10px] tabular-nums text-muted">{inDeck + planned || ''}</span>
                <div className="flex w-full flex-col justify-end overflow-hidden rounded-t" style={{ height: `${((inDeck + planned) / peak) * 44}px` }}>
                  <div className="w-full bg-accent/40" style={{ flex: planned }} />
                  <div className="w-full bg-accent" style={{ flex: inDeck }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-0.5 flex gap-1 text-[10px] text-muted">
            {s.curve.map((_, i) => (
              <span key={i} className="w-6 text-center">
                {i === 7 ? '7+' : i}
              </span>
            ))}
          </div>
        </div>
        {colors.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Spells by color">
            {colors.map(([c, n]) => (
              <li key={c} className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5" title={COLOR_LABEL[c]}>
                <span className="h-2.5 w-2.5 rounded-full border border-line" style={{ background: COLOR_DOT[c] }} />
                <span className="tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        )}
        {s.planned > 0 && (
          <span className="flex items-center gap-1 text-[11px] text-muted">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-accent" /> in the deck
            <span className="ml-2 inline-block h-2.5 w-2.5 rounded-sm bg-accent/40" /> planned
          </span>
        )}
      </div>
      {s.warnings.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-xs text-warn">
          {s.warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

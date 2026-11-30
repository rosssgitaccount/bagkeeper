/** A small line graph of daily prices (gaps for unknown days are bridged). Colored by its own direction. */
export function Sparkline({ values, width = 72, height = 24, className = '', label }: { values: (number | null)[]; width?: number; height?: number; className?: string; label?: string }) {
  const pts = values.map((v, k) => (v == null ? null : ([k, v] as const))).filter((p): p is readonly [number, number] => p !== null);
  if (pts.length < 2) return null;
  const min = Math.min(...pts.map((p) => p[1]));
  const max = Math.max(...pts.map((p) => p[1]));
  const pad = 2;
  const x = (k: number) => pad + (k / Math.max(1, values.length - 1)) * (width - pad * 2);
  const y = (v: number) => (max === min ? height / 2 : pad + (1 - (v - min) / (max - min)) * (height - pad * 2));
  const first = pts[0][1];
  const last = pts[pts.length - 1][1];
  const tone = last > first ? 'text-ok' : last < first ? 'text-danger' : 'text-muted';
  const line = pts.map(([k, v]) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={`${tone} ${className}`} role="img" aria-label={label ?? 'Price graph'}>
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(pts[pts.length - 1][0])} cy={y(last)} r={2.25} fill="currentColor" />
    </svg>
  );
}

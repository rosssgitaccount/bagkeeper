import { Link } from 'react-router-dom';

const SIZES = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-lg',
  xl: 'text-3xl px-3 py-1',
};

/** Bag id rendered like the physical sticker: bold monospace on a cream label. */
export function BagLabel({ label, size = 'md', to, title }: { label: string; size?: keyof typeof SIZES; to?: string; title?: string }) {
  const cls = `label-tag ${SIZES[size]}`;
  if (to)
    return (
      <Link to={to} className={`${cls} hover:brightness-95`} title={title}>
        {label}
      </Link>
    );
  return (
    <span className={cls} title={title}>
      {label}
    </span>
  );
}

/** Location chip for inbox/out locations (not stickers). */
export function LocationChip({ label, to }: { label: string; to?: string }) {
  const cls = 'inline-flex items-center rounded-[4px] border border-dashed border-muted/60 px-1.5 py-0.5 font-mono text-xs font-bold text-muted';
  return to ? (
    <Link to={to} className={cls}>
      {label}
    </Link>
  ) : (
    <span className={cls}>{label}</span>
  );
}

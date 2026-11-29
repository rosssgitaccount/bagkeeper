import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export function EmptyState({ icon = 'cards', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-raised text-muted">
        <Icon name={icon} size={28} />
      </div>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <div className="max-w-sm text-sm text-muted">{children}</div>}
      {action}
    </div>
  );
}

export function PageHeader({ title, children, back }: { title: ReactNode; children?: ReactNode; back?: () => void }) {
  return (
    <div className="mb-3 flex min-h-[44px] flex-wrap items-center gap-2">
      {back && (
        <button className="icon-btn -ml-2" aria-label="Back" onClick={back}>
          <Icon name="back" />
        </button>
      )}
      <h1 className="min-w-0 flex-1 truncate text-xl font-bold">{title}</h1>
      {children}
    </div>
  );
}

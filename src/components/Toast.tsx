import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastInput {
  message: string;
  tone?: 'info' | 'success' | 'warn' | 'error';
  action?: ToastAction;
  /** ms; 0 keeps it until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

interface ToastApi {
  show: (t: ToastInput) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

const TONE: Record<NonNullable<ToastInput['tone']>, string> = {
  info: 'border-line',
  success: 'border-ok/60',
  warn: 'border-warn/70',
  error: 'border-danger/70',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (t: ToastInput) => {
      const id = next.current++;
      setItems((list) => [...list.slice(-1), { ...t, id }]);
      const duration = t.duration ?? (t.action ? 7000 : 3500);
      if (duration > 0) setTimeout(() => dismiss(id), duration);
      return id;
    },
    [dismiss],
  );
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-[76px] z-[60] flex flex-col items-center gap-2 px-4 min-[900px]:bottom-6" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border bg-raised px-4 py-3 text-sm shadow-xl ${TONE[t.tone ?? 'info']}`}>
            <span className="flex-1">{t.message}</span>
            {t.action && (
              <button
                className="btn btn-sm btn-primary"
                onClick={async () => {
                  dismiss(t.id);
                  await t.action!.onClick();
                }}
              >
                {t.action.label}
              </button>
            )}
            <button className="icon-btn -mr-2 h-9 w-9 text-muted" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

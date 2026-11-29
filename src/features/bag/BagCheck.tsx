import { useEffect, useMemo, useRef, useState } from 'react';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useCollection, useOnline } from '../../db/hooks';
import { editCopies } from '../../db/repo';
import { undoLast } from '../../db/write';
import { CONDITIONS, FINISHES, type Entry } from '../../db/types';
import { KNOWN_LANGS } from '../../import/normalize';
import { FINISH_LABEL, formatMoney, unitPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { PrintingPicker } from '../import/CardSearch';

interface Slide {
  item: SearchItem;
  /** Which copy of the stack this slide shows (1-based). */
  copy: number;
  /** Position in the bag (1 = front). */
  pos: number;
}

/**
 * Flip through a bag one physical card at a time, in bag order, and fix the version, finish,
 * condition or language of each card as you go. Changes save immediately.
 */
export function BagCheck({ items, label, onClose }: { items: SearchItem[]; label: string; onClose: () => void }) {
  const { settings } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const [index, setIndex] = useState(0);
  const [picking, setPicking] = useState(false);
  const [allCopies, setAllCopies] = useState(false);
  const [busy, setBusy] = useState(false);
  const touchX = useRef<number | null>(null);

  const slides: Slide[] = useMemo(() => {
    const out: Slide[] = [];
    for (const item of items) for (let c = 1; c <= item.entry.quantity; c++) out.push({ item, copy: c, pos: out.length + 1 });
    return out;
  }, [items]);
  const total = slides.length;
  const at = Math.min(index, Math.max(0, total - 1));
  const slide = slides[at];

  const go = (d: number) => {
    setPicking(false);
    setAllCopies(false);
    setIndex((i) => Math.max(0, Math.min(total - 1, i + d)));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!slide) return null;
  const { item } = slide;
  const e = item.entry;
  const stack = e.quantity;

  const apply = async (patch: Partial<Pick<Entry, 'scryfallId' | 'finish' | 'condition' | 'language'>>, what: string) => {
    setBusy(true);
    try {
      await editCopies(e.id, allCopies ? stack : 1, patch);
      toast.show({
        message: `${item.name}: ${what}${stack > 1 ? (allCopies ? ` (all ${stack})` : ' (this card)') : ''}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={`Check cards in ${label}`}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="label-tag text-sm">{label}</span>
        <span className="flex-1 text-sm text-muted tabular-nums">
          Card {slide.pos} of {total}
        </span>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="h-1 bg-raised">
        <div className="h-full bg-accent" style={{ width: `${(slide.pos / total) * 100}%` }} />
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-md flex-col gap-3 px-4 py-3">
          <div
            className="relative mx-auto w-full max-w-[min(100%,40dvh)]"
            onTouchStart={(ev) => (touchX.current = ev.touches[0].clientX)}
            onTouchEnd={(ev) => {
              if (touchX.current == null) return;
              const dx = ev.changedTouches[0].clientX - touchX.current;
              touchX.current = null;
              if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
            }}
          >
            <CardImage card={item.card} name={item.name} size="normal" eager />
            <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-sm font-bold text-white">#{slide.pos}</span>
            <FoilMark finish={e.finish} className="absolute bottom-2 left-2 text-xs" />
          </div>

          <div className="text-center">
            <div className="text-lg font-semibold">{item.name}</div>
            <div className="text-sm text-muted">
              {item.card?.set_name} · {item.card?.set.toUpperCase()} #{item.card?.collector_number} · {formatMoney(unitPrice(item.card, e.finish, settings), settings.currency)}
            </div>
            {stack > 1 && (
              <div className="mt-1 text-xs text-muted">
                Copy {slide.copy} of {stack} identical cards here
              </div>
            )}
          </div>

          {stack > 1 && (
            <div className="flex gap-2 text-sm" role="radiogroup" aria-label="Apply changes to">
              <button role="radio" aria-checked={!allCopies} className={`btn btn-sm flex-1 ${!allCopies ? 'btn-primary' : ''}`} onClick={() => setAllCopies(false)}>
                Change this card
              </button>
              <button role="radio" aria-checked={allCopies} className={`btn btn-sm flex-1 ${allCopies ? 'btn-primary' : ''}`} onClick={() => setAllCopies(true)}>
                Change all {stack}
              </button>
            </div>
          )}

          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Finish</div>
            <div className="flex gap-2" role="radiogroup" aria-label="Finish">
              {FINISHES.map((f) => (
                <button
                  key={f}
                  role="radio"
                  aria-checked={e.finish === f}
                  disabled={busy}
                  className={`btn flex-1 ${e.finish === f ? 'btn-primary' : ''}`}
                  onClick={() => e.finish !== f && void apply({ finish: f }, FINISH_LABEL[f].toLowerCase())}
                >
                  {f !== 'nonfoil' && <span aria-hidden="true">✦</span>} {FINISH_LABEL[f]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Condition</div>
            <div className="flex gap-1.5" role="radiogroup" aria-label="Condition">
              {CONDITIONS.map((c) => (
                <button
                  key={c}
                  role="radio"
                  aria-checked={e.condition === c}
                  disabled={busy}
                  className={`btn btn-sm flex-1 px-1 ${e.condition === c ? 'btn-primary' : ''}`}
                  onClick={() => e.condition !== c && void apply({ condition: c }, c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Version</div>
              <button className="btn w-full" disabled={!online || !item.card} onClick={() => setPicking((p) => !p)}>
                {picking ? 'Hide versions' : 'Change version…'}
              </button>
            </div>
            <label className="flex flex-col">
              <span className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Language</span>
              <select className="select" value={e.language} disabled={busy} onChange={(ev) => void apply({ language: ev.target.value }, ev.target.value)}>
                {KNOWN_LANGS.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
          </div>
          {!online && <p className="text-xs text-warn">Changing the version needs a connection.</p>}
          {picking && item.card && (
            <PrintingPicker
              name={item.card.name}
              selectedId={item.card.id}
              onPick={(c) => {
                setPicking(false);
                if (c.id !== item.card?.id) void apply({ scryfallId: c.id }, `${c.set.toUpperCase()} #${c.collector_number}`);
              }}
            />
          )}
        </div>
      </div>

      <div className="flex gap-2 border-t border-line bg-bg px-4 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <button className="btn flex-1" disabled={at === 0} onClick={() => go(-1)}>
          <Icon name="back" size={18} /> Previous
        </button>
        {at < total - 1 ? (
          <button className="btn btn-primary flex-[2]" onClick={() => go(1)}>
            Next <Icon name="next" size={18} />
          </button>
        ) : (
          <button className="btn btn-primary flex-[2]" onClick={onClose}>
            <Icon name="check" size={18} /> Done
          </button>
        )}
      </div>
    </div>
  );
}

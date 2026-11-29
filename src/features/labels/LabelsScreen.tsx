import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { useCollection } from '../../db/hooks';
import { PageHeader, EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { compareSlots } from '../../storage/model';

export function bagUrl(label: string): string {
  return `${window.location.origin}${window.location.pathname}#/bag/${encodeURIComponent(label)}`;
}

function QrImage({ text, size }: { text: string; size: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(text, { margin: 0, width: size * 3, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((url) => !cancelled && setSrc(url))
      .catch(() => setSrc(null));
    return () => {
      cancelled = true;
    };
  }, [text, size]);
  return src ? <img src={src} alt={`QR code for ${text}`} width={size} height={size} style={{ width: size, height: size }} /> : <div style={{ width: size, height: size }} className="bg-white" />;
}

/** Printable 2" × 1" label sheet with the bag ID and a QR code that opens the bag. */
export default function LabelsScreen() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { bags, boxes, slots, labelOf } = useCollection();
  const [showNickname, setShowNickname] = useState(true);
  const bagParam = params.get('bags');
  const boxParam = params.get('box');

  const chosen = useMemo(() => {
    let list = slots;
    if (bagParam) {
      const ids = new Set(bagParam.split(',').filter(Boolean));
      list = slots.filter((s) => ids.has(s.id));
    } else if (boxParam && boxParam !== 'all') list = slots.filter((s) => s.boxId === boxParam);
    else if (!boxParam) list = [];
    return [...list].sort(compareSlots).map((s) => ({ slot: s, label: labelOf(s.id), bag: bags.find((b) => b.id === s.id)! }));
  }, [slots, bags, bagParam, boxParam, labelOf]);

  return (
    <div>
      <div className="no-print">
        <PageHeader title="Print labels" back={() => navigate(-1)}>
          <button className="btn btn-primary" disabled={!chosen.length} onClick={() => window.print()}>
            <Icon name="print" size={18} /> Print {chosen.length || ''}
          </button>
        </PageHeader>
        <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Labels for
            <select
              className="select"
              value={bagParam ? 'selected' : boxParam ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'selected') return;
                setParams(v ? { box: v } : {});
              }}
            >
              <option value="">Choose…</option>
              {bagParam && <option value="selected">Selected bags ({bagParam.split(',').length})</option>}
              <option value="all">All bags</option>
              {[...boxes]
                .sort((a, b) => a.number - b.number)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--accent))]" checked={showNickname} onChange={(e) => setShowNickname(e.target.checked)} />
            Show nickname
          </label>
          <p className="text-xs text-muted">2″ × 1″ labels. In the print dialog, set scale to 100% (no “fit to page”). Scan a QR code with your phone camera to open that bag.</p>
        </div>
      </div>
      {!chosen.length ? (
        <div className="no-print">
          <EmptyState icon="qr" title="Pick which labels to print" />
        </div>
      ) : (
        <div className="print-sheet flex flex-wrap gap-[0.1in] bg-white p-3 text-black">
          {chosen.map(({ slot, label, bag }) => (
            <div key={slot.id} className="print-label flex items-center gap-[0.08in] overflow-hidden rounded-[0.06in] border border-dashed border-neutral-400 bg-white p-[0.07in] text-black">
              <QrImage text={bagUrl(label)} size={66} />
              <div className="min-w-0 flex-1">
                <div className="whitespace-nowrap font-mono font-black leading-none tracking-tight" style={{ fontSize: `${Math.min(24, 104 / (0.62 * Math.max(4, label.length)))}px` }}>
                  {label}
                </div>
                {showNickname && bag?.nickname && <div className="mt-1 truncate text-[8pt]">{bag.nickname}</div>}
                <div className="mt-1 text-[6.5pt] text-neutral-600">Bagkeeper</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

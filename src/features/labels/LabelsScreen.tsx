import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { useCollection, useMeta, useSessionState } from '../../db/hooks';
import { getMeta, setMeta } from '../../db/db';
import { PageHeader, EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { compareSlots, nextSlotAfter, rowLimit } from '../../storage/model';
import { toSlotBoxes } from '../../storage/slots';
import { PREPRINTED_KEY, formatLabel } from '../../lib/labels';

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

type Format = 'sticker' | 'insert';

const FORMATS: { value: Format; label: string; perPage: number; hint: string }[] = [
  { value: 'sticker', label: 'Stickers 2″ × 1″', perPage: 27, hint: 'Stick on the outside of the bag. 27 per letter page.' },
  {
    value: 'insert',
    label: 'Bag inserts (stick up above the bag)',
    perPage: 6,
    hint: 'Cut along the dashed lines. Stand the insert at the bottom of the team bag behind the cards; the top part with the ID and QR code sticks up above the bag so you can read it in the box. 6 per page.',
  },
];

/** Insert heights: a sleeved card is about 3.6″ and a team bag about 3.9″ inside, so the top ~1.1″ label shows above the bag. */
const INSERT_HEIGHTS = [4.5, 4.75, 5];
/** Height of the label area at the top of an insert, in inches. */
const INSERT_BAND = 1.1;

interface LabelItem {
  key: string;
  label: string;
  nickname?: string;
  place: string;
}

function StickerLabel({ item, showNickname }: { item: LabelItem; showNickname: boolean }) {
  return (
    <div className="print-label flex items-center gap-[0.08in] overflow-hidden rounded-[0.06in] border border-dashed border-neutral-400 bg-white p-[0.07in] text-black">
      <QrImage text={bagUrl(item.label)} size={66} />
      <div className="min-w-0 flex-1">
        <div className="whitespace-nowrap font-mono font-black leading-none tracking-tight" style={{ fontSize: `${Math.min(24, 104 / (0.62 * Math.max(4, item.label.length)))}px` }}>
          {item.label}
        </div>
        {showNickname && item.nickname && <div className="mt-1 truncate text-[8pt]">{item.nickname}</div>}
        <div className="mt-1 text-[6.5pt] text-neutral-600">Bagkeeper</div>
      </div>
    </div>
  );
}

function InsertLabel({ item, showNickname, height }: { item: LabelItem; showNickname: boolean; height: number }) {
  return (
    <div className="print-insert flex flex-col overflow-hidden border border-dashed border-neutral-400 bg-white text-black" style={{ height: `${height}in` }}>
      {/* The part that sticks up above the bag: bag ID and QR code. */}
      <div className="flex items-center gap-[0.08in] px-[0.1in]" style={{ height: `${INSERT_BAND}in` }}>
        <div className="min-w-0 flex-1">
          <div className="whitespace-nowrap font-mono font-black leading-none tracking-tight" style={{ fontSize: `${Math.min(30, 132 / (0.62 * Math.max(4, item.label.length)))}px` }}>
            {item.label}
          </div>
          <div className="mt-[0.04in] truncate text-[7.5pt] text-neutral-700">{item.place}</div>
          {showNickname && item.nickname && <div className="truncate text-[8.5pt] font-semibold">{item.nickname}</div>}
        </div>
        <QrImage text={bagUrl(item.label)} size={84} />
      </div>
      <div className="border-t-2 border-neutral-800 px-[0.1in] pt-[0.03in] text-[6.5pt] text-neutral-600">▲ Keep this part above the bag</div>
      <div className="flex-1" />
      <div className="px-[0.1in] pb-[0.06in] text-center text-[6.5pt] text-neutral-500">▼ This end goes to the bottom of the bag, behind the cards</div>
    </div>
  );
}

/** Printable bag labels: stickers or inserts, for existing bags or printed ahead for future ones. */
export default function LabelsScreen() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { bags, boxes, slots, labelOf, settings } = useCollection();
  const [showNickname, setShowNickname] = useState(true);
  const [format, setFormat] = useSessionState<Format>('labels.format', 'sticker');
  const [insertHeight, setInsertHeight] = useSessionState<number>('labels.insertHeight', 4.75);
  const preprinted = useMeta<string[]>(PREPRINTED_KEY, []);
  const bagParam = params.get('bags');
  const boxParam = params.get('box');
  const ahead = params.get('ahead') === '1';
  const fmt = FORMATS.find((f) => f.value === format) ?? FORMATS[0];

  // Print-ahead settings
  const sortedBoxes = useMemo(() => [...boxes].sort((a, b) => a.number - b.number), [boxes]);
  const [aheadBox, setAheadBox] = useState('');
  const [aheadRow, setAheadRow] = useState(1);
  const [aheadFrom, setAheadFrom] = useState<number | null>(null);
  const [aheadCount, setAheadCount] = useState<number | null>(null);
  const box = sortedBoxes.find((b) => b.id === aheadBox) ?? sortedBoxes[0];
  const nextFree = useMemo(() => {
    if (!box) return 1;
    const used = slots.filter((s) => s.boxId === box.id && s.row === aheadRow).map((s) => s.position);
    return used.length ? Math.max(...used) + 1 : 1;
  }, [slots, box, aheadRow]);
  const from = aheadFrom ?? nextFree;
  const count = aheadCount ?? fmt.perPage;

  const chosen: LabelItem[] = useMemo(() => {
    if (ahead) {
      if (!box) return [];
      // Walk forward slot by slot; a full row (bags-per-row limit) continues on the next row or box.
      const sboxes = toSlotBoxes(boxes);
      const out: LabelItem[] = [];
      let cur = { boxId: box.id, row: aheadRow, position: from };
      const limit = rowLimit(box, settings.maxBagsPerRow, aheadRow);
      // Once the labels leave the chosen row, skip positions that already have a bag.
      const taken = new Set(slots.map((s) => `${s.boxId}|${s.row}|${s.position}`));
      // Past the last box's last full row there's no room left: no more labels.
      const advance = (from: typeof cur) => {
        let next = nextSlotAfter(sboxes, from, settings.maxBagsPerRow);
        for (let guard = 0; guard < 5000 && next && (next.boxId !== box.id || next.row !== aheadRow) && taken.has(`${next.boxId}|${next.row}|${next.position}`); guard++) {
          next = nextSlotAfter(sboxes, next, settings.maxBagsPerRow);
        }
        return next;
      };
      if (limit && cur.position > limit) {
        const next = advance({ ...cur, position: limit });
        if (!next) return [];
        cur = next;
      }
      for (let i = 0; i < Math.max(0, Math.min(500, count)); i++) {
        const bx = boxes.find((b) => b.id === cur.boxId) ?? box;
        const label = formatLabel(settings.labelFormat, bx.number, cur.row, cur.position);
        out.push({ key: label, label, place: `${bx.name} · row ${cur.row} · position ${cur.position}` });
        const next = advance(cur);
        if (!next) break;
        cur = next;
      }
      return out;
    }
    let list = slots;
    if (bagParam) {
      const ids = new Set(bagParam.split(',').filter(Boolean));
      list = slots.filter((s) => ids.has(s.id));
    } else if (boxParam && boxParam !== 'all') list = slots.filter((s) => s.boxId === boxParam);
    else if (!boxParam) list = [];
    return [...list].sort(compareSlots).map((s) => {
      const bag = bags.find((b) => b.id === s.id);
      const bx = boxes.find((b) => b.id === s.boxId);
      return { key: s.id, label: labelOf(s.id), nickname: bag?.nickname, place: `${bx?.name ?? 'Box'} · row ${s.row} · position ${s.position}` };
    });
  }, [ahead, box, count, from, aheadRow, settings.labelFormat, settings.maxBagsPerRow, slots, bags, boxes, bagParam, boxParam, labelOf]);

  const already = ahead ? chosen.filter((c) => preprinted.includes(c.label)).length : 0;

  const print = async () => {
    window.print();
    if (ahead) {
      const list = await getMeta<string[]>(PREPRINTED_KEY, []);
      await setMeta(PREPRINTED_KEY, [...new Set([...list, ...chosen.map((c) => c.label)])]);
      toast.show({ message: `Remembered ${chosen.length} labels as printed ahead. Imports won't ask you to print them again.`, tone: 'success' });
    }
  };

  const source = ahead ? 'ahead' : bagParam ? 'selected' : (boxParam ?? '');

  return (
    <div>
      <div className="no-print">
        <PageHeader title="Print labels" back={() => navigate(-1)}>
          <button className="btn btn-primary" disabled={!chosen.length} onClick={() => void print()}>
            <Icon name="print" size={18} /> Print {chosen.length || ''}
          </button>
        </PageHeader>
        <div className="card mb-4 flex flex-col gap-3 p-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Labels for
              <select
                className="select"
                value={source}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'selected') return;
                  if (v === 'ahead') return setParams({ ahead: '1' });
                  setParams(v ? { box: v } : {});
                }}
              >
                <option value="">Choose…</option>
                {bagParam && <option value="selected">Selected bags ({bagParam.split(',').length})</option>}
                <option value="all">All bags</option>
                {sortedBoxes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
                <option value="ahead">Future bags (print ahead)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Format
              <select className="select" value={fmt.value} onChange={(e) => setFormat(e.target.value as Format)}>
                {FORMATS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            {fmt.value === 'insert' && (
              <label className="flex flex-col gap-1 text-sm font-medium">
                Insert height
                <select className="select" value={insertHeight} onChange={(e) => setInsertHeight(Number(e.target.value))}>
                  {INSERT_HEIGHTS.map((h) => (
                    <option key={h} value={h}>
                      2.5″ × {h}″{h === 4.75 ? ' (standard team bags)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex min-h-[44px] items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--accent))]" checked={showNickname} onChange={(e) => setShowNickname(e.target.checked)} />
              Show nickname
            </label>
          </div>

          {ahead && (
            <div className="flex flex-col gap-2 rounded-lg bg-bg/40 p-3 text-sm">
              {!box ? (
                <p className="text-warn">Create a box first (Storage → Box).</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="flex flex-col gap-1">
                      Box
                      <select
                        className="select"
                        value={box.id}
                        onChange={(e) => {
                          setAheadBox(e.target.value);
                          setAheadRow(1);
                          setAheadFrom(null);
                        }}
                      >
                        {sortedBoxes.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      Row
                      <select
                        className="select"
                        value={aheadRow}
                        onChange={(e) => {
                          setAheadRow(Number(e.target.value));
                          setAheadFrom(null);
                        }}
                      >
                        {Array.from({ length: box.rows }, (_, i) => i + 1).map((r) => (
                          <option key={r} value={r}>
                            Row {r}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      From position
                      <input className="input w-24" type="number" min={1} max={999} value={from} onChange={(e) => setAheadFrom(Math.max(1, Number(e.target.value) || 1))} />
                    </label>
                    <label className="flex flex-col gap-1">
                      How many
                      <input className="input w-24" type="number" min={1} max={500} value={count} onChange={(e) => setAheadCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
                    </label>
                  </div>
                  <p className="text-xs text-muted">
                    {chosen[0]?.label} to {chosen[chosen.length - 1]?.label}. One full page is {fmt.perPage}, so no paper is wasted. Starts after the last bag in this row (position {nextFree}); a full row continues on the next one. Labels
                    printed here are remembered, so imports that open these bags won't ask you to print them again.
                    {already > 0 && <span className="text-warn"> {already} of these were already printed ahead.</span>}
                  </p>
                </>
              )}
            </div>
          )}

          <p className="text-xs text-muted">
            {fmt.hint} In the print dialog, set scale to 100% (no “fit to page”). Scan a QR code with your phone camera to open that bag.
          </p>
        </div>
      </div>
      {!chosen.length ? (
        <div className="no-print">
          <EmptyState icon="qr" title="Pick which labels to print" />
        </div>
      ) : fmt.value === 'sticker' ? (
        <div className="print-sheet flex flex-wrap gap-[0.1in] bg-white p-3 text-black">
          {chosen.map((item) => (
            <StickerLabel key={item.key} item={item} showNickname={showNickname} />
          ))}
        </div>
      ) : (
        <div className="print-sheet flex flex-wrap bg-white p-3 text-black">
          {chosen.map((item) => (
            <InsertLabel key={item.key} item={item} showNickname={showNickname} height={insertHeight} />
          ))}
        </div>
      )}
    </div>
  );
}

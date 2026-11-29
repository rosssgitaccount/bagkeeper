import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCollection, useMeta, useOnline } from '../../db/hooks';
import { PREPRINTED_KEY } from '../../lib/labels';
import { db } from '../../db/db';
import { csvHeaders, detectFormat, parseImport } from '../../import/detect';
import { guessMapping, headerSignature } from '../../import/csv';
import { FORMAT_LABEL, type ColumnMapping, type ImportFormat, type ParseResult } from '../../import/types';
import { resolveRows, type ResolvedRow } from '../../scryfall/resolver';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards, getSets, setCodeForName } from '../../scryfall/cache';
import { commitImport, updateSettings, undoImport } from '../../db/repo';
import type { ImportBatch, ImportSource } from '../../db/types';
import { readFileText } from '../../lib/download';
import { PageHeader } from '../../components/EmptyState';
import { ProgressBar, Spinner } from '../../components/FillBar';
import { Icon } from '../../components/Icon';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { useToast } from '../../components/Toast';
import { ColumnMapper } from './ColumnMapper';
import { NameAutocomplete, PrintingPicker } from './CardSearch';
import { TargetPicker, usePlan, TARGET_LABEL, type ImportTarget } from './TargetPicker';
import { describeChunk } from '../../storage/model';
import { formatLabel } from '../../lib/labels';
import { usdPrice } from '../../lib/format';
import { describeBinderPull, splitForBinder } from '../../storage/binder';
import { BagLabel } from '../../components/BagLabel';
import { Dialog } from '../../components/Dialog';

type Step = 'source' | 'mapping' | 'resolving' | 'review' | 'done';

interface ReviewRow extends ResolvedRow {
  include: boolean;
}

const STATUS_ICON = { exact: '✓', fuzzy: '~', unresolved: '✗' } as const;

function RowFixer({ row, onFix, onClose }: { row: ReviewRow; onFix: (r: ReviewRow) => void; onClose: () => void }) {
  const [name, setName] = useState<string | null>(row.card?.name ?? null);
  const online = useOnline();
  return (
    <Dialog open onClose={onClose} title={`Fix line ${row.row.line}: “${row.row.name}”`} wide>
      {!online && <p className="mb-2 text-sm text-warn">You're offline — fixing needs Scryfall.</p>}
      <div className="mb-3">
        <NameAutocomplete initial={row.card?.name ?? row.row.name} onPick={setName} autoFocus />
      </div>
      {name && (
        <PrintingPicker
          name={name}
          selectedId={row.card?.id}
          onPick={(card) => {
            onFix({ ...row, card, status: 'exact', printingGuessed: false, note: undefined, include: true });
            onClose();
          }}
        />
      )}
    </Dialog>
  );
}

export default function ImportScreen() {
  const { boxes, labelOf, settings } = useCollection();
  const toast = useToast();
  const navigate = useNavigate();
  const online = useOnline();
  const [step, setStep] = useState<Step>('source');
  const [text, setText] = useState('');
  const [filename, setFilename] = useState<string | undefined>();
  const [format, setFormat] = useState<ImportFormat>('text');
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number; phase: string } | null>(null);
  const [target, setTarget] = useState<ImportTarget>({ mode: boxes.length ? 'recommended' : 'inbox' });
  const [fixing, setFixing] = useState<ReviewRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [useBinder, setUseBinder] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const preprinted = useMeta<string[]>(PREPRINTED_KEY, []);

  // Rows in physical stack order, top card first (card 1 in every instruction is the top of the stack).
  const included = useMemo(() => {
    const list = rows.filter((r) => r.include && r.card);
    return settings.stackOrder === 'reversed' ? list.reverse() : list;
  }, [rows, settings.stackOrder]);
  const threshold = settings.binderThreshold;
  const binderOn = useBinder && threshold > 0;
  // Cards over the binder threshold come out of the stack first; the rest are bagged in scan order.
  const binderSplit = useMemo(
    () => splitForBinder(included.map((r) => ({ quantity: r.row.quantity, card: r.card, finish: r.row.finish })), binderOn ? threshold : 0),
    [included, binderOn, threshold],
  );
  const binderRowSet = useMemo(() => new Set(binderSplit.picks.map((p) => included[p.rowIndex])), [binderSplit, included]);
  const bagRows = useMemo(() => binderSplit.bagRows.map((i) => included[i]), [binderSplit, included]);
  const binderCount = binderSplit.picks.reduce((s, p) => s + p.quantity, 0);
  const names = useMemo(() => bagRows.flatMap((r) => Array<string>(r.row.quantity).fill(r.card!.name)), [bagRows]);
  const totalCards = names.length + binderCount;
  const { plan, error: planError } = usePlan(names, target);
  const chunkLabel = (c: { bagId: string; boxNumber: number; row: number; position: number; kind: string }) =>
    c.kind === 'new' ? formatLabel(settings.labelFormat, c.boxNumber, c.row, c.position) : labelOf(c.bagId);

  const counts = useMemo(() => {
    const c = { exact: 0, fuzzy: 0, unresolved: 0, guessed: 0 };
    for (const r of rows) {
      if (!r.include) continue;
      c[r.status]++;
      if (r.card && r.printingGuessed && r.status === 'exact') c.guessed++;
    }
    return c;
  }, [rows]);

  const loadText = (t: string, name?: string) => {
    setText(t);
    setFilename(name);
    setError(null);
    const f = detectFormat(t);
    setFormat(f);
    if (f === 'generic') {
      const headers = csvHeaders(t) ?? [];
      const saved = settings.columnMappings[headerSignature(headers)] as ColumnMapping | undefined;
      setMapping(saved ?? guessMapping(headers));
      setStep('mapping');
      return;
    }
    void runParse(t, f);
  };

  const runParse = async (t: string, f: ImportFormat, m?: ColumnMapping) => {
    const result = parseImport(t, { format: f, mapping: m });
    setParsed(result);
    if (!result.rows.length) {
      setError(result.issues.length ? `No cards found. ${result.issues[0].message} (line ${result.issues[0].line})` : 'No cards found in that input.');
      setStep('source');
      return;
    }
    setStep('resolving');
    setProgress({ done: 0, total: result.rows.length, phase: 'Matching cards' });
    try {
      const resolved = await resolveRows(result.rows, {
        client: scryfall,
        getCached: (ids) => db.cardCache.bulkGet(ids),
        getCachedByPrint: (set, cn) => db.cardCache.where('[set+collector_number]').equals([set, cn]).first(),
        store: cacheScryfallCards,
        setCodeForName: async (name) => setCodeForName(await getSets(), name),
        onProgress: (done, total, phase) => setProgress({ done, total, phase }),
      });
      setRows(resolved.map((r) => ({ ...r, include: true })));
      setStep('review');
    } catch (e) {
      setError(`Couldn't reach Scryfall: ${(e as Error).message}. Check your connection, or try again.`);
      setStep('source');
    } finally {
      setProgress(null);
    }
  };

  const onFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    loadText(await readFileText(file), file.name);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const source: ImportSource = format === 'generic' ? 'generic' : format;
      const b = await commitImport({
        rows: bagRows.map((r) => ({ row: r.row, card: r.card! })),
        binderRows: binderSplit.picks.map((p) => ({ row: included[p.rowIndex].row, card: included[p.rowIndex].card! })),
        binderInstruction: binderSplit.picks.length ? describeBinderPull(binderSplit.picks, threshold) + (names.length ? '. Then count the rest of the stack from 1.' : '') : undefined,
        source,
        filename,
        targetMode: target.mode,
        plan: target.mode === 'inbox' || !names.length ? undefined : plan,
        unresolved: rows.filter((r) => r.include && !r.card).length,
        skipped: rows.filter((r) => !r.include).length,
      });
      if (format === 'generic' && parsed?.headers) {
        await updateSettings({ columnMappings: { ...settings.columnMappings, [headerSignature(parsed.headers)]: mapping } });
      }
      setBatch(b);
      setStep('done');
      window.scrollTo(0, 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setStep('source');
    setText('');
    setRows([]);
    setParsed(null);
    setBatch(null);
    setFilename(undefined);
    setError(null);
  };

  // ---------------------------------------------------------------- render steps

  if (step === 'done' && batch) {
    const bagIds = batch.targetBagIds;
    const toBinder = batch.counts.binder ?? 0;
    const bagged = batch.counts.cards - toBinder;
    return (
      <div>
        <PageHeader title="Import complete" />
        <div className="card mb-4 p-4">
          <p className="text-lg font-semibold">
            {bagged > 0 && (
              <>
                {bagged} card{bagged === 1 ? '' : 's'} added
                {bagIds.length ? (
                  <>
                    {' '}
                    to{' '}
                    {bagIds.map((id, i) => (
                      <span key={id}>
                        {i > 0 && ', '}
                        <BagLabel label={labelOf(id)} to={`/bag/${encodeURIComponent(labelOf(id))}`} size="sm" />
                      </span>
                    ))}
                  </>
                ) : (
                  ' to the Inbox'
                )}
              </>
            )}
            {toBinder > 0 && (
              <>
                {bagged > 0 ? ' and ' : ''}
                <Link className="text-accent underline" to="/binder">
                  {toBinder} {bagged > 0 ? '' : `card${toBinder === 1 ? '' : 's'} added `}to the Binder
                </Link>
              </>
            )}
          </p>
          {(batch.counts.unresolved > 0 || batch.counts.skipped > 0) && (
            <p className="mt-1 text-sm text-warn">
              {batch.counts.unresolved} unresolved and {batch.counts.skipped} skipped lines were not imported.
            </p>
          )}
        </div>
        {batch.instructions && batch.instructions.length > 0 && (
          <div className="card mb-4 p-4">
            <h2 className="section-title mb-2">Split your stack</h2>
            <ol className="flex flex-col gap-2">
              {batch.instructions.map((line, i) => (
                <li key={i} className="flex gap-2 text-sm">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-raised text-xs font-bold">{i + 1}</span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {(() => {
            const toPrint = batch.createdBagIds.filter((id) => !preprinted.includes(labelOf(id)));
            const ahead = batch.createdBagIds.length - toPrint.length;
            return (
              <>
                {toPrint.length > 0 && (
                  <Link className="btn btn-primary" to={`/labels?bags=${toPrint.join(',')}`}>
                    <Icon name="print" size={18} /> Print {toPrint.length} new label{toPrint.length === 1 ? '' : 's'}
                  </Link>
                )}
                {ahead > 0 && (
                  <span className="self-center text-sm text-muted">
                    {ahead} new bag label{ahead === 1 ? ' was' : 's were'} printed ahead; use {ahead === 1 ? 'it' : 'them'}.
                  </span>
                )}
              </>
            );
          })()}
          <button className="btn" onClick={reset}>
            Import another stack
          </button>
          <button
            className="btn btn-danger"
            onClick={async () => {
              await undoImport(batch.id);
              toast.show({ message: 'Import undone', tone: 'success' });
              navigate('/import/history');
            }}
          >
            <Icon name="undo" size={18} /> Undo import
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Import">
        <Link className="btn btn-sm" to="/import/history">
          <Icon name="history" size={16} /> History
        </Link>
        <Link className="btn btn-sm" to="/add">
          <Icon name="plus" size={16} /> Quick add
        </Link>
      </PageHeader>

      {error && (
        <div className="card mb-3 border-danger/60 p-3 text-sm text-danger" role="alert">
          {error}
        </div>
      )}

      {step === 'source' && (
        <div className="flex flex-col gap-4">
          {!online && <p className="text-sm text-warn">You're offline. Importing needs Scryfall to identify cards (cards already in the cache still work).</p>}
          <div
            className={`card flex flex-col items-center gap-3 border-2 border-dashed p-6 text-center ${dragging ? 'border-accent bg-accent/5' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void onFiles(e.dataTransfer.files);
            }}
          >
            <Icon name="import" size={32} className="text-muted" />
            <div className="text-sm text-muted">ManaBox, Delver Lens or Moxfield CSV, or any CSV — drop it here</div>
            <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>
              Choose file
            </button>
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => void onFiles(e.target.files)} />
          </div>
          <div className="card p-4">
            <label htmlFor="paste" className="section-title mb-2 block">
              Or paste a list
            </label>
            <textarea
              id="paste"
              className="input min-h-[160px] py-2 font-mono text-sm"
              placeholder={'4 Lightning Bolt\n1 Sol Ring (C21) 263 *F*\nCounterspell'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button className="btn btn-primary" disabled={!text.trim()} onClick={() => loadText(text)}>
                Continue
              </button>
              {text.trim() && <span className="text-xs text-muted">Detected: {FORMAT_LABEL[detectFormat(text)]}</span>}
            </div>
          </div>
          <details className="card p-4 text-sm">
            <summary className="cursor-pointer font-semibold">How to export from ManaBox</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
              <li>Scan one bag's worth of cards into a new ManaBox binder or list.</li>
              <li>Open it, tap ⋮ → Export → CSV, and save/share the file.</li>
              <li>Choose that file here. Pick "Recommended bags" or "Auto-fill bags".</li>
              <li>Follow the split instructions to cut the physical stack into bags.</li>
            </ol>
          </details>
        </div>
      )}

      {step === 'mapping' && (
        <div className="flex flex-col gap-3">
          <ColumnMapper text={text} mapping={mapping} onChange={setMapping} />
          <div className="flex gap-2">
            <button className="btn" onClick={reset}>
              Back
            </button>
            <button
              className="btn btn-primary"
              disabled={!Object.values(mapping).some((f) => f === 'name' || f === 'scryfallId')}
              onClick={() => void runParse(text, 'generic', mapping)}
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {step === 'resolving' && progress && (
        <div className="card flex flex-col gap-3 p-4">
          <div className="flex items-center gap-2 text-sm">
            <Spinner /> {progress.phase}… ({FORMAT_LABEL[format]}
            {filename ? `, ${filename}` : ''})
          </div>
          <ProgressBar value={progress.done} max={progress.total} label="Cards identified" />
        </div>
      )}

      {step === 'review' && (
        <div className="flex flex-col gap-4">
          <div className="card flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm">
            <span className="font-semibold">{FORMAT_LABEL[format]}</span>
            {filename && <span className="text-muted">{filename}</span>}
            <span>
              <span className="text-ok">✓ {counts.exact}</span> · <span className="text-warn">~ {counts.fuzzy}</span> · <span className="text-danger">✗ {counts.unresolved}</span>
            </span>
            <span className="text-muted">{totalCards} cards to import</span>
            {parsed && parsed.issues.length > 0 && <span className="text-warn">{parsed.issues.length} lines skipped while reading</span>}
          </div>

          <div className="card flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm">
            <label htmlFor="stack-order" className="font-semibold">
              Top of your pile
            </label>
            <select
              id="stack-order"
              className="select min-w-0 flex-1"
              value={settings.stackOrder}
              onChange={(e) => void updateSettings({ stackOrder: e.target.value as 'reversed' | 'scan' })}
            >
              <option value="reversed">Last card in the list</option>
              <option value="scan">First card in the list</option>
            </select>
            {included.length > 1 && included[0].card!.name !== included[included.length - 1].card!.name ? (
              <span className="w-full" role="status">
                Check: the card on top of your pile should be <span className="font-semibold">{included[0].card!.name}</span>. If{' '}
                <span className="font-semibold">{included[included.length - 1].card!.name}</span> is on top instead, switch this before importing.
              </span>
            ) : (
              <span className="w-full text-xs text-muted">Card 1 in the instructions below is the card on top of your pile.</span>
            )}
          </div>

          {threshold > 0 && (
            <div className={`card p-3 ${binderOn && binderCount ? 'border-accent/60' : ''}`}>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={useBinder} onChange={(e) => setUseBinder(e.target.checked)} />
                <span className="text-sm">
                  <span className="font-semibold">Send cards over ${threshold.toFixed(2)} to the Binder</span>
                  <span className="block text-xs text-muted">TCGplayer market price (via Scryfall). Change the amount in Settings.</span>
                </span>
              </label>
              {binderOn &&
                (binderSplit.picks.length ? (
                  <p className="mt-2 text-sm">
                    <span className="mr-1 rounded bg-accent/15 px-1.5 py-0.5 text-xs font-bold text-accent">$ {binderCount}</span>
                    {describeBinderPull(binderSplit.picks, threshold)}
                    {names.length > 0 && <span className="text-muted"> Card numbers in the instructions below count the stack without them.</span>}
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-muted">No cards over ${threshold.toFixed(2)} in this stack.</p>
                ))}
            </div>
          )}

          <TargetPicker target={target} onChange={setTarget} />

          {names.length > 0 && planError && <p className="text-sm text-warn">{planError}</p>}
          {names.length > 0 && plan && plan.chunks.length > 0 && (
            <div className="card p-3">
              <h2 className="section-title mb-2">Physical instructions ({TARGET_LABEL[target.mode]})</h2>
              <ol className="flex flex-col gap-1.5 text-sm">
                {plan.chunks.map((c, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-muted">{i + 1}.</span>
                    <span>{describeChunk(c, chunkLabel(c))}</span>
                  </li>
                ))}
              </ol>
              {plan.chunks.some((c) => c.after > c.capacity) && <p className="mt-2 text-sm text-warn">This puts a bag over its capacity.</p>}
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line px-3 py-2">
              <h2 className="section-title flex-1">Preview</h2>
              {counts.unresolved + counts.fuzzy > 0 && <span className="text-xs text-muted">Tap ✗ or ~ rows to fix them</span>}
            </div>
            <ul>
              {(showAll ? rows : rows.slice(0, 200)).map((r, i) => (
                <li key={`${r.row.line}-${i}`} className={`flex items-center gap-2 border-b border-line/60 px-3 py-2 text-sm last:border-0 ${r.include ? '' : 'opacity-50'}`}>
                  <span
                    className={`w-5 shrink-0 text-center font-bold ${r.status === 'exact' ? 'text-ok' : r.status === 'fuzzy' ? 'text-warn' : 'text-danger'}`}
                    title={r.note ?? r.status}
                    aria-label={r.status}
                  >
                    {STATUS_ICON[r.status]}
                  </span>
                  <div className="w-9 shrink-0">{r.card ? <CardImage card={r.card} /> : <div className="aspect-[488/680] rounded bg-raised" />}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium">{r.card?.name ?? r.row.name}</span>
                      <FoilMark finish={r.row.finish} />
                    </div>
                    <div className="truncate text-xs text-muted">
                      {r.card ? `${r.card.set.toUpperCase()} #${r.card.collector_number} · ${r.card.set_name}` : `line ${r.row.line}: not found`}
                      {r.row.condition !== 'NM' && ` · ${r.row.condition}`}
                      {r.row.language !== 'en' && ` · ${r.row.language}`}
                      {r.printingGuessed && r.status === 'exact' && ' · any printing'}
                      {r.note && ` · ${r.note}`}
                    </div>
                  </div>
                  {binderRowSet.has(r) && (
                    <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-xs font-bold text-accent" title="Goes to the Binder">
                      ${usdPrice(r.card, r.row.finish)?.toFixed(2)} → Binder
                    </span>
                  )}
                  <span className="w-8 text-right font-semibold tabular-nums">×{r.row.quantity}</span>
                  <button className="btn btn-sm px-2" onClick={() => setFixing(r)} aria-label={`Fix ${r.row.name}`}>
                    {r.status === 'exact' ? 'Edit' : 'Fix'}
                  </button>
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[rgb(var(--accent))]"
                    aria-label={`Include ${r.row.name}`}
                    checked={r.include}
                    onChange={() => setRows((list) => list.map((x) => (x === r ? { ...x, include: !x.include } : x)))}
                  />
                </li>
              ))}
            </ul>
            {!showAll && rows.length > 200 && (
              <button className="btn btn-ghost w-full rounded-none" onClick={() => setShowAll(true)}>
                Show all {rows.length} lines
              </button>
            )}
          </div>

          <div className="sticky bottom-[64px] z-10 -mx-4 flex gap-2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur min-[900px]:bottom-0">
            <button className="btn" onClick={reset}>
              Cancel
            </button>
            <button className="btn btn-primary flex-1" disabled={busy || !totalCards || (names.length > 0 && target.mode !== 'inbox' && !plan)} onClick={confirm}>
              {busy ? <Spinner /> : <Icon name="check" size={18} />} Import {totalCards} cards
              {!names.length
                ? ' to the Binder'
                : `${binderCount > 0 ? `: ${names.length}` : ''}${target.mode === 'inbox' ? ' to Inbox' : plan ? ` into ${plan.chunks.length} bag${plan.chunks.length === 1 ? '' : 's'}` : ''}`}
              {names.length > 0 && binderCount > 0 ? `, ${binderCount} to Binder` : ''}
            </button>
          </div>
        </div>
      )}

      {fixing && (
        <RowFixer
          row={fixing}
          onClose={() => setFixing(null)}
          onFix={(fixed) => setRows((list) => list.map((x) => (x === fixing ? fixed : x)))}
        />
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCollection, useMeta } from '../../db/hooks';
import { db } from '../../db/db';
import { NameAutocomplete, PrintingPicker } from './CardSearch';
import { CONDITIONS, INBOX_ID, type CachedCard, type Condition, type Finish } from '../../db/types';
import { BagPicker, type PickedLocation } from '../../components/BagPicker';
import { suggestBagForSingle } from '../../storage/planner';
import { commitImport } from '../../db/repo';
import { PageHeader } from '../../components/EmptyState';
import { CardImage } from '../../components/CardImage';
import { useToast } from '../../components/Toast';
import { undoLast } from '../../db/write';
import { BagLabel } from '../../components/BagLabel';
import { FINISH_LABEL } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { KNOWN_LANGS } from '../../import/normalize';
import type { AllocationPlan } from '../../storage/model';
import { makeChunk } from '../../storage/model';

/** One-handed single-card add: name → printing → qty/finish → bag (remembers the last bag). */
export default function QuickAdd() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { slots, labelOf, slotById } = useCollection();
  const lastBagId = useMeta<string | undefined>('lastBagId', undefined);
  const [name, setName] = useState<string | null>(null);
  const [card, setCard] = useState<CachedCard | null>(null);
  const [qty, setQty] = useState(1);
  const [finish, setFinish] = useState<Finish>('nonfoil');
  const [condition, setCondition] = useState<Condition>('NM');
  const [language, setLanguage] = useState('en');
  const [dest, setDest] = useState<PickedLocation | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const id = params.get('card');
    if (!id) return;
    void db.cardCache.get(id).then((c) => {
      if (c) {
        setCard(c);
        setName(c.name);
      }
    });
  }, [params]);

  const suggestion = useMemo(() => suggestBagForSingle(slots, lastBagId), [slots, lastBagId]);
  useEffect(() => {
    if (!dest && suggestion) setDest({ type: 'bag', id: suggestion.id });
  }, [suggestion, dest]);

  const add = async () => {
    if (!card || !dest) return;
    setBusy(true);
    try {
      let plan: AllocationPlan | undefined;
      if (dest.type === 'bag') {
        const slot = slotById.get(dest.id);
        if (slot) plan = { chunks: [makeChunk(slot, 'existing', slot.physical + slot.reserved, 0, qty, Array(qty).fill(card.name))], newBags: [] };
      }
      const row = { row: { line: 1, name: card.name, quantity: qty, finish, condition, language, setCode: card.set, collectorNumber: card.collector_number }, card };
      await commitImport({
        rows: dest.type === 'binder' ? [] : [row],
        binderRows: dest.type === 'binder' ? [row] : undefined,
        source: 'quickadd',
        targetMode: dest.type === 'bag' ? 'bag' : dest.type,
        plan,
      });
      toast.show({
        message: `Added ${qty}× ${card.name} to ${dest.type === 'bag' ? labelOf(dest.id) : dest.type === 'binder' ? 'the Binder' : 'Inbox'}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
      setCard(null);
      setName(null);
      setQty(1);
      setFinish('nonfoil');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Quick add" back={() => navigate(-1)} />
      <div className="flex flex-col gap-4">
        <section>
          <div className="section-title mb-1.5">1 · Card</div>
          <NameAutocomplete key={name ?? 'empty'} initial={name ?? ''} onPick={(n) => (setName(n), setCard(null))} autoFocus={!name} />
        </section>

        {name && (
          <section>
            <div className="section-title mb-1.5">2 · Printing</div>
            {card ? (
              <div className="card flex items-center gap-3 p-2">
                <div className="w-16">
                  <CardImage card={card} />
                </div>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-semibold">{card.name}</div>
                  <div className="text-muted">
                    {card.set_name} · <span className="uppercase">{card.set}</span> #{card.collector_number}
                  </div>
                </div>
                <button className="btn btn-sm" onClick={() => setCard(null)}>
                  Change
                </button>
              </div>
            ) : (
              <PrintingPicker name={name} onPick={setCard} />
            )}
          </section>
        )}

        {card && (
          <>
            <section className="grid grid-cols-2 gap-3">
              <div>
                <div className="section-title mb-1.5">3 · Quantity</div>
                <div className="flex items-center gap-2">
                  <button className="icon-btn border border-line" aria-label="Fewer" onClick={() => setQty(Math.max(1, qty - 1))}>
                    <Icon name="minus" />
                  </button>
                  <input className="input w-16 text-center" type="number" inputMode="numeric" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} aria-label="Quantity" />
                  <button className="icon-btn border border-line" aria-label="More" onClick={() => setQty(qty + 1)}>
                    <Icon name="plus" />
                  </button>
                </div>
              </div>
              <div>
                <div className="section-title mb-1.5">Finish</div>
                <div className="flex gap-1" role="radiogroup" aria-label="Finish">
                  {(['nonfoil', 'foil', 'etched'] as const)
                    .filter((f) => !card.finishes || card.finishes.includes(f) || f === finish)
                    .map((f) => (
                      <button key={f} role="radio" aria-checked={finish === f} className={`chip ${finish === f ? 'border-accent bg-accent/15' : ''}`} onClick={() => setFinish(f)}>
                        {FINISH_LABEL[f]}
                      </button>
                    ))}
                </div>
              </div>
            </section>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">
                Condition {condition} · Language {language}
              </summary>
              <div className="mt-2 flex gap-2">
                <select className="select" value={condition} onChange={(e) => setCondition(e.target.value as Condition)} aria-label="Condition">
                  {CONDITIONS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select className="select" value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
                  {KNOWN_LANGS.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </div>
            </details>
            <section>
              <div className="section-title mb-1.5">4 · Bag</div>
              {suggestion && (dest?.id !== suggestion.id || dest.type !== 'bag') && (
                <button className="btn mb-2 w-full justify-start" onClick={() => setDest({ type: 'bag', id: suggestion.id })}>
                  Suggested: <BagLabel label={labelOf(suggestion.id)} size="sm" />
                  <span className="text-xs text-muted">
                    {suggestion.physical + suggestion.reserved}/{suggestion.capacity}
                  </span>
                </button>
              )}
              <BagPicker value={dest} onChange={setDest} label="Put it in" />
              {dest?.type === 'inbox' && dest.id === INBOX_ID && <p className="mt-1 text-xs text-muted">Goes to the Inbox until you place it.</p>}
            </section>
            <button className="btn btn-primary sticky bottom-[72px] z-10 w-full text-base min-[900px]:bottom-4" disabled={busy || !dest} onClick={add}>
              <Icon name="plus" /> Add {qty}× {card.name}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

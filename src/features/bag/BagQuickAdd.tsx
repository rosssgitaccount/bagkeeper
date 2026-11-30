import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark, LanguageButtons } from '../../components/LanguagePicker';
import { languageName } from '../../lib/languages';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useCollection, useOnline } from '../../db/hooks';
import { commitImport } from '../../db/repo';
import { undoLast } from '../../db/write';
import { CONDITIONS, FINISHES, type CachedCard, type Condition, type Finish } from '../../db/types';
import { FINISH_LABEL, formatMoney, unitPrice } from '../../lib/format';
import { makeChunk } from '../../storage/model';
import { NameAutocomplete, PrintingPicker } from '../import/CardSearch';

/**
 * Add cards straight into the bag you're looking at. They go in at the back of the bag, and the
 * panel stays open so you can add the next card right away.
 */
export function BagQuickAdd({ bagId, label, onClose }: { bagId: string; label: string; onClose: () => void }) {
  const { slotById, settings } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const [name, setName] = useState<string | null>(null);
  const [card, setCard] = useState<CachedCard | null>(null);
  const [qty, setQty] = useState(1);
  const [finish, setFinish] = useState<Finish>('nonfoil');
  const [condition, setCondition] = useState<Condition>('NM');
  // Kept between cards: a run of Japanese cards stays Japanese until you change it.
  const [language, setLanguage] = useState('en');
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const [round, setRound] = useState(0);
  const slot = slotById.get(bagId);
  const inBag = slot ? slot.physical : 0;

  const add = async () => {
    if (!card || !slot) return;
    setBusy(true);
    try {
      const plan = { chunks: [makeChunk(slot, 'existing', slot.physical + slot.reserved, 0, qty, Array<string>(qty).fill(card.name))], newBags: [] };
      await commitImport({
        rows: [{ row: { line: 1, name: card.name, quantity: qty, finish, condition, language, setCode: card.set, collectorNumber: card.collector_number }, card }],
        source: 'quickadd',
        targetMode: 'bag',
        plan,
      });
      toast.show({ message: `Added ${qty}× ${card.name}${language !== 'en' ? ` (${languageName(language)})` : ''} to ${label}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      setAdded((n) => n + qty);
      // Ready for the next card.
      setCard(null);
      setName(null);
      setQty(1);
      setFinish('nonfoil');
      setRound((r) => r + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Add cards to ${label}`}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {added ? 'Done' : 'Cancel'}
          </button>
          <button className="btn btn-primary flex-1" disabled={busy || !card} onClick={add}>
            <Icon name="plus" size={18} /> Add {qty > 1 ? `${qty}× ` : ''}
            {card ? card.name : 'card'}
          </button>
        </>
      }
    >
      <p className="mb-3 text-xs text-muted">
        New cards go in at the back of the bag (card {inBag + 1}
        {qty > 1 ? `–${inBag + qty}` : ''} of {inBag + qty}).{added > 0 && ` Added ${added} so far.`}
      </p>
      {!online && <p className="mb-2 text-sm text-warn">You're offline. Looking up cards needs Scryfall.</p>}

      <NameAutocomplete key={round} onPick={(n) => (setName(n), setCard(null))} autoFocus />

      {name && !card && (
        <div className="mt-3">
          <div className="mb-1 text-sm font-medium">Which version?</div>
          <PrintingPicker name={name} onPick={setCard} />
        </div>
      )}

      {card && (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div className="w-16 shrink-0">
              <CardImage card={card} name={card.name} />
            </div>
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex items-center gap-1.5 font-semibold">
                <span className="truncate">{card.name}</span>
                <FoilMark finish={finish} />
                <LangMark language={language} />
              </div>
              <div className="text-xs text-muted">
                {card.set_name} · {card.set.toUpperCase()} #{card.collector_number} · {formatMoney(unitPrice(card, finish, settings), settings.currency)}
              </div>
              <button className="btn btn-sm mt-1" onClick={() => setCard(null)}>
                Other version
              </button>
            </div>
          </div>
          <div className="flex gap-2" role="radiogroup" aria-label="Finish">
            {FINISHES.map((f) => (
              <button key={f} role="radio" aria-checked={finish === f} className={`btn btn-sm flex-1 ${finish === f ? 'btn-primary' : ''}`} onClick={() => setFinish(f)}>
                {f !== 'nonfoil' && <span aria-hidden="true">✦</span>} {FINISH_LABEL[f]}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Condition">
            {CONDITIONS.map((c) => (
              <button key={c} role="radio" aria-checked={condition === c} className={`btn btn-sm flex-1 px-1 ${condition === c ? 'btn-primary' : ''}`} onClick={() => setCondition(c)}>
                {c}
              </button>
            ))}
          </div>
          <div>
            <div className="mb-1 text-sm font-medium">Language</div>
            <LanguageButtons value={language} onChange={setLanguage} />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="font-medium">Quantity</span>
            <button className="icon-btn border border-line" aria-label="One fewer" onClick={() => setQty((q) => Math.max(1, q - 1))}>
              <Icon name="minus" size={18} />
            </button>
            <span className="w-8 text-center text-lg font-semibold tabular-nums">{qty}</span>
            <button className="icon-btn border border-line" aria-label="One more" onClick={() => setQty((q) => q + 1)}>
              <Icon name="plus" size={18} />
            </button>
          </div>
          {slot && slot.physical + slot.reserved + qty > slot.capacity && <p className="text-xs text-warn">This puts the bag over its capacity ({slot.capacity}).</p>}
        </div>
      )}
    </Dialog>
  );
}

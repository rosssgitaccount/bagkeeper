import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useCollection, useOnline } from '../../db/hooks';
import { editEntry } from '../../db/repo';
import { undoLast } from '../../db/write';
import { CONDITIONS, FINISHES, type CachedCard, type Condition, type Finish } from '../../db/types';
import { LanguageSelect } from '../../components/LanguagePicker';
import { FINISH_LABEL, formatMoney, unitPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { PrintingPicker } from '../import/CardSearch';
import { scryfall } from '../../scryfall/client';

/** Edit one stack in a bag, binder, the Inbox or a deck: version (printing), foil, condition, language and quantity. */
export function EntryEditDialog({ item, onClose }: { item: SearchItem; onClose: () => void }) {
  const { settings } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const [card, setCard] = useState<CachedCard | undefined>(item.card);
  const [finish, setFinish] = useState<Finish>(item.entry.finish);
  const [condition, setCondition] = useState<Condition>(item.entry.condition);
  const [language, setLanguage] = useState(item.entry.language);
  const [quantity, setQuantity] = useState(item.entry.quantity);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Start fetching the other versions right away, so they're usually there by the time you ask.
  const printsName = item.card?.name;
  useEffect(() => {
    if (online && printsName) scryfall.printsCached(printsName).catch(() => undefined);
  }, [online, printsName]);
  const place = item.entry.locationType === 'binder' ? 'binder' : item.entry.locationType === 'inbox' ? 'Inbox' : item.entry.locationType === 'out' ? 'deck' : item.entry.locationType === 'wish' ? 'wishlist' : 'bag';

  const changed =
    card?.id !== item.entry.scryfallId ||
    finish !== item.entry.finish ||
    condition !== item.entry.condition ||
    language !== item.entry.language ||
    quantity !== item.entry.quantity;

  const save = async () => {
    setBusy(true);
    try {
      await editEntry(item.entry.id, { scryfallId: card?.id ?? item.entry.scryfallId, finish, condition, language, quantity });
      toast.show({ message: quantity > 0 ? `Updated ${card?.name ?? item.name}` : `Removed ${item.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${item.name}`}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary flex-1" disabled={busy || !changed} onClick={save}>
            <Icon name="check" size={18} /> {quantity > 0 ? 'Save' : `Remove from ${place === 'Inbox' ? 'the Inbox' : place}`}
          </button>
        </>
      }
    >
      <div className="flex gap-3">
        <div className="w-24 shrink-0">
          <CardImage card={card} name={card?.name ?? item.name} size="normal" lang={language} />
        </div>
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex items-center gap-1.5 font-semibold">
            <span className="truncate">{card?.name ?? item.name}</span>
            <FoilMark finish={finish} />
          </div>
          <div className="text-xs text-muted">
            {card?.set_name} · {card?.set.toUpperCase()} #{card?.collector_number}
          </div>
          <div className="mt-1 text-xs text-muted">{formatMoney(unitPrice(card, finish, settings), settings.currency)} each</div>
          <button className="btn btn-sm mt-2" disabled={!online || !card} onClick={() => setPicking((p) => !p)}>
            {picking ? 'Hide versions' : 'Change version'}
          </button>
          {!online && <p className="mt-1 text-xs text-warn">Changing the version needs a connection.</p>}
          {place === 'binder' && <p className="mt-1 text-xs text-muted">The card stays in its pocket.</p>}
        </div>
      </div>

      {picking && card && (
        <div className="mt-3">
          <PrintingPicker
            name={card.name}
            selectedId={card.id}
            onPick={(c) => {
              setCard(c);
              setPicking(false);
            }}
          />
        </div>
      )}

      <div className="mt-4 flex flex-col gap-3 text-sm">
        <div>
          <div className="mb-1 font-medium">Finish</div>
          <div className="flex gap-2" role="radiogroup" aria-label="Finish">
            {FINISHES.map((f) => (
              <button key={f} role="radio" aria-checked={finish === f} className={`btn btn-sm flex-1 ${finish === f ? 'btn-primary' : ''}`} onClick={() => setFinish(f)}>
                {f !== 'nonfoil' && <span aria-hidden="true">✦</span>} {FINISH_LABEL[f]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-1 flex-col gap-1">
            <span className="font-medium">Condition</span>
            <select className="select" value={condition} onChange={(e) => setCondition(e.target.value as Condition)}>
              {CONDITIONS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1">
            <span className="font-medium">Language</span>
            <LanguageSelect value={language} onChange={setLanguage} />
          </label>
        </div>
        <div>
          <div className="mb-1 font-medium">Quantity</div>
          <div className="flex items-center gap-2">
            <button className="icon-btn border border-line" aria-label="One fewer" onClick={() => setQuantity((q) => Math.max(0, q - 1))}>
              <Icon name="minus" size={18} />
            </button>
            <span className="w-10 text-center text-lg font-semibold tabular-nums">{quantity}</span>
            <button className="icon-btn border border-line" aria-label="One more" onClick={() => setQuantity((q) => q + 1)}>
              <Icon name="plus" size={18} />
            </button>
            {quantity === 0 && <span className="text-xs text-warn">Saving removes this card from the {place === 'Inbox' ? 'Inbox' : place}.</span>}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

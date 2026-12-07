import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { LanguageSelect } from '../../components/LanguagePicker';
import { addWish, updateWish } from '../../db/repo';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards } from '../../scryfall/cache';
import { Spinner } from '../../components/FillBar';
import { useCollection } from '../../db/hooks';
import { undoLast } from '../../db/write';
import type { CachedCard, Entry, Finish } from '../../db/types';
import { FINISH_LABEL } from '../../lib/format';
import { NameAutocomplete, PrintingPicker } from '../import/CardSearch';

/**
 * Pick a card you want (any card, owned or not) and put it on the wishlist, or plan it in a binder
 * pocket. `start` skips straight to choosing the printing of a known card. `edit` changes a wish you have.
 */
export function AddWishDialog({ onClose, binderId, slot, where, start, startName, deckId, edit }: { onClose: () => void; binderId?: string; slot?: number; where?: string; start?: CachedCard; /** Start at choosing a printing of this card. */ startName?: string; deckId?: string; edit?: Entry }) {
  const toast = useToast();
  const { pullLists, cards } = useCollection();
  const decks = pullLists.filter((p) => p.kind === 'deck').sort((a, b) => a.name.localeCompare(b.name));
  const editCard = edit ? cards.get(edit.scryfallId) : undefined;
  /** '' = the wishlist; else the deck you're building it for. */
  const [forDeck, setForDeck] = useState(deckId ?? (edit && decks.some((d) => d.id === edit.locationId) ? edit.locationId : ''));
  const deckName = decks.find((d) => d.id === forDeck)?.name;
  const [name, setName] = useState<string | null>(start?.name ?? startName ?? editCard?.name ?? null);
  const [card, setCard] = useState<CachedCard | null>(start ?? editCard ?? null);
  const [finish, setFinish] = useState<Finish>(edit?.finish ?? 'nonfoil');
  const [language, setLanguage] = useState(edit?.language ?? 'en');
  const [quantity, setQuantity] = useState(edit?.quantity ?? 1);
  const [notes, setNotes] = useState(edit?.notes ?? '');
  const [anyPrinting, setAnyPrinting] = useState(edit?.anyPrinting ?? false);
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState(false);
  const planning = (binderId !== undefined && slot !== undefined) || Boolean(edit?.binderSlots?.length);

  /** Any printing will do: take Scryfall's usual printing of the card as the example. */
  const pickAny = async () => {
    if (!name) return;
    setFinding(true);
    try {
      const found = await scryfall.named(name);
      if (found) {
        const [c] = await cacheScryfallCards([found]);
        setCard(c);
        setAnyPrinting(true);
      }
    } catch {
      toast.show({ message: "Couldn't reach Scryfall; pick a printing below instead", tone: 'warn' });
    } finally {
      setFinding(false);
    }
  };

  const save = async () => {
    if (!card) return;
    setBusy(true);
    try {
      if (edit) {
        await updateWish(edit.id, { scryfallId: card.id, quantity, finish, language, notes: notes.trim() || undefined, anyPrinting, deckId: planning ? undefined : forDeck });
        toast.show({ message: `Updated ${card.name}`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
        onClose();
        return;
      }
      await addWish({ scryfallId: card.id, quantity: planning ? 1 : quantity, finish, language, binderId, slot, notes: notes.trim() || undefined, deckId: planning ? undefined : forDeck || undefined, anyPrinting });
      toast.show({
        message: planning ? `Planned ${card.name} here (wanted)` : deckName ? `Planned ${card.name} for ${deckName}` : `Added ${card.name} to your wishlist`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={edit ? `Edit ${editCard?.name ?? 'wanted card'}` : planning ? `Plan a card${where ? ` in ${where}` : ''}` : deckName ? `Plan a card for ${deckName}` : 'Add to wishlist'}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary flex-1" disabled={!card || busy} onClick={save}>
            <Icon name={edit ? 'check' : 'plus'} size={18} /> {edit ? 'Save' : planning ? 'Put it here (wanted)' : deckName ? 'Add to the deck plan' : 'Add to wishlist'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {planning && !edit && <p className="text-muted">It shows faded with a “Wanted” tag, so you can see how the page will look. It isn't counted as yours; when you get the card, tap it and choose “Got it”.</p>}
        <NameAutocomplete key={name ?? 'empty'} initial={name ?? ''} onPick={(n) => (setName(n), setCard(null))} autoFocus={!name} />
        {name &&
          (card ? (
            <div className="card flex items-center gap-3 p-2">
              <div className="w-16">
                <CardImage card={card} lang={language} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{card.name}</div>
                <div className="text-muted">
                  {anyPrinting ? 'Any printing (e.g. ' : ''}
                  {card.set_name} · <span className="uppercase">{card.set}</span> #{card.collector_number}
                  {anyPrinting ? ')' : ''}
                </div>
              </div>
              <button className="btn btn-sm" onClick={() => setCard(null)}>
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex-1 text-muted">Pick the printing you want, or:</p>
                <button className="btn btn-sm" disabled={finding} onClick={pickAny}>
                  {finding && <Spinner />} Any printing will do
                </button>
              </div>
              <PrintingPicker name={name} selectedId={edit?.scryfallId} onPick={setCard} />
            </>
          ))}
        {card && (
          <label className="flex cursor-pointer items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[rgb(var(--accent))]" checked={anyPrinting} onChange={(e) => setAnyPrinting(e.target.checked)} />
            <span>
              <span className="font-medium">Any printing will do</span>
              <span className="block text-xs text-muted">The printing shown is just an example (its price is used for totals). Your list says just the card name, and when you get it you say which printing it is.</span>
            </span>
          </label>
        )}
        {card && (
          <>
            <div className="flex gap-2" role="radiogroup" aria-label="Finish">
              {(['nonfoil', 'foil', 'etched'] as Finish[]).map((f) => (
                <button key={f} role="radio" aria-checked={finish === f} className={`btn btn-sm flex-1 ${finish === f ? 'btn-primary' : ''}`} onClick={() => setFinish(f)}>
                  {FINISH_LABEL[f]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              <label className="flex flex-1 flex-col gap-1">
                <span className="font-medium">Language</span>
                <LanguageSelect value={language} onChange={setLanguage} />
              </label>
              {(!planning || (edit && !edit.binderSlots?.length)) && (
                <label className="flex w-28 flex-col gap-1">
                  <span className="font-medium">How many</span>
                  <input className="input" type="number" min={1} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))} />
                </label>
              )}
            </div>
            {!planning && decks.length > 0 && (
              <label className="flex flex-col gap-1">
                <span className="font-medium">For</span>
                <select className="select" value={forDeck} onChange={(e) => setForDeck(e.target.value)}>
                  <option value="">My wishlist</option>
                  {decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      Deck: {d.name}
                    </option>
                  ))}
                </select>
                {forDeck && <span className="text-xs text-muted">Planned for the deck. If you own a spare copy it shows where it is; otherwise it goes on your wishlist.</span>}
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className="font-medium">Note (optional)</span>
              <input className="input" placeholder="e.g. for the dragons page, up to $10" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </>
        )}
      </div>
    </Dialog>
  );
}

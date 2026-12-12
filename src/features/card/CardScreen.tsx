import { useEffect, useMemo, useState } from 'react';
import { AddWishDialog } from '../wishlist/AddWishDialog';
import { deckPath } from '../../decks/cube';
import { languageName, sharedLanguage } from '../../lib/languages';
import { useLocalizedImages } from '../../scryfall/localized';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { useCollection } from '../../db/hooks';
import { CardImage } from '../../components/CardImage';
import { ManaCost } from '../../components/ManaCost';
import { BagLabel, LocationChip } from '../../components/BagLabel';
import { Icon } from '../../components/Icon';
import { PageHeader } from '../../components/EmptyState';
import { FINISH_LABEL, formatMoney, unitPrice } from '../../lib/format';
import { createPullList, rematchPullList, setEntryQuantity, setEntryTags, updateEntry, normalizeTag } from '../../db/repo';
import { write, undoLast } from '../../db/write';
import { MoveDialog } from '../search/MoveDialog';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards } from '../../scryfall/cache';
import { Spinner } from '../../components/FillBar';
import { locationPath } from '../search/ResultViews';
import { CONDITIONS, type Entry, type PullList } from '../../db/types';
import { LanguageSelect } from '../../components/LanguagePicker';
import { normalizeName } from '../../lib/text';
import { PopularWithCard } from '../decks/PopularWithCard';
import { PendingMoveNote } from '../../components/PendingMoveNote';
import { PriceTrend } from '../prices/PriceTrend';
import { EntryEditDialog } from '../bag/EntryEditDialog';
import { SellDialog } from '../sell/SellDialog';
import type { SearchItem } from '../../search/matcher';

function TagEditor({ entry }: { entry: Entry }) {
  const [text, setText] = useState('');
  const add = async () => {
    const t = normalizeTag(text);
    if (!t) return;
    await setEntryTags(entry.id, [...entry.tags, t]);
    setText('');
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {entry.tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-xs">
          #{t}
          <button className="h-6 w-6 rounded-full text-muted hover:bg-line" aria-label={`Remove tag ${t}`} onClick={() => setEntryTags(entry.id, entry.tags.filter((x) => x !== t))}>
            ×
          </button>
        </span>
      ))}
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="input h-9 min-h-[36px] w-28 px-2 text-sm" placeholder="add tag" value={text} onChange={(e) => setText(e.target.value)} aria-label="Add a tag" />
        <button className="btn btn-sm" type="submit" disabled={!text.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}

function AddToPullDialog({ open, onClose, name }: { open: boolean; onClose: () => void; name: string }) {
  const lists = useLiveQuery(() => db.pullLists.filter((p) => p.status === 'active').toArray(), []) ?? [];
  const [qty, setQty] = useState(1);
  const [newName, setNewName] = useState('');
  const toast = useToast();
  const navigate = useNavigate();
  const addTo = async (list: PullList) => {
    await write((w) => w.put('pullLists', { ...list, decklist: `${list.decklist.trimEnd()}\n${qty} ${name}` }), { label: `Add ${name} to ${list.name}`, kind: 'pull' });
    await rematchPullList(list.id);
    toast.show({ message: `Added ${qty} ${name} to ${list.name}`, tone: 'success', action: { label: 'Open', onClick: () => navigate(`/pull/${list.id}`) } });
    onClose();
  };
  return (
    <Dialog open={open} onClose={onClose} title={`Add ${name} to a pull list`}>
      <label className="mb-3 flex items-center gap-2 text-sm">
        Quantity
        <input type="number" min={1} className="input w-24" value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
      </label>
      <div className="flex flex-col gap-2">
        {lists.map((l) => (
          <button key={l.id} className="btn justify-start" onClick={() => addTo(l)}>
            {l.name}
          </button>
        ))}
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const list = await createPullList({ name: newName || 'New deck', decklist: `${qty} ${name}`, exactPrinting: false, ignoreBasics: false });
            onClose();
            navigate(`/pull/${list.id}`);
          }}
        >
          <input className="input" placeholder="New pull list name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button className="btn btn-primary" type="submit">
            Create
          </button>
        </form>
      </div>
    </Dialog>
  );
}

export default function CardScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { index, settings, pullLists, wishes, sold, cards: cardMap } = useCollection();
  const [sellItem, setSellItem] = useState<SearchItem | null>(null);
  const deckIds = useMemo(() => new Set(pullLists.filter((p) => p.kind === 'deck').map((p) => p.id)), [pullLists]);
  const cached = useLiveQuery(() => db.cardCache.get(id), [id]);
  const [face, setFace] = useState(0);
  // The big picture shows the language of your copies of this printing (when they're all one language);
  // with copies in several languages, a button for each.
  const [pictureLang, setPictureLang] = useState<string | undefined>(undefined);
  const [moveEntry, setMoveEntry] = useState<Entry | null>(null);
  const [editItem, setEditItem] = useState<SearchItem | null>(null);
  const [pullOpen, setPullOpen] = useState(false);
  const [wishOpen, setWishOpen] = useState(false);
  const [fetching, setFetching] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (cached !== undefined || !id || !navigator.onLine) return;
    setFetching(true);
    scryfall
      .cardById(id)
      .then((c) => (c ? cacheScryfallCards([c]) : null))
      .catch(() => null)
      .finally(() => setFetching(false));
  }, [cached, id]);

  const card = cached;
  const copies = useMemo(() => {
    if (!card) return [];
    const key = card.oracle_id ?? normalizeName(card.name);
    return index.items.filter((i) => i.groupKey === key).sort((a, b) => Number(b.entry.scryfallId === id) - Number(a.entry.scryfallId === id) || a.locSort - b.locSort);
  }, [index, card, id]);
  const total = copies.reduce((s, i) => s + i.entry.quantity, 0);
  // Copies of this card you've sold (any printing).
  const soldHere = useMemo(() => {
    if (!card) return [];
    const key = card.oracle_id ?? normalizeName(card.name);
    return sold.filter((e) => e.sale && (cardMap.get(e.scryfallId)?.oracle_id ?? normalizeName(cardMap.get(e.scryfallId)?.name ?? '')) === key).sort((a, b) => b.sale!.at - a.sale!.at);
  }, [sold, cardMap, card]);
  const thisPrinting = copies.filter((i) => i.entry.scryfallId === id);
  const langChoices = [...new Set(['en', ...thisPrinting.map((i) => i.entry.language || 'en')])].filter((l, _, all) => all.length > 1 || l !== 'en');
  const shownLang = pictureLang ?? sharedLanguage(thisPrinting);
  const localized = useLocalizedImages(card, shownLang);
  const value = copies.reduce((s, i) => s + (unitPrice(i.card, i.entry.finish, settings) ?? 0) * i.entry.quantity, 0);

  if (!card) {
    return (
      <div>
        <PageHeader title="Card" back={() => navigate(-1)} />
        {fetching ? <Spinner /> : <p className="text-muted">This card isn't in the local cache{navigator.onLine ? '' : ' and you are offline'}.</p>}
      </div>
    );
  }
  const faces = card.card_faces ?? [];
  const isDfc = faces.length > 1 && Boolean(faces[1]?.image_uris);
  const shown = faces.length ? faces : [{ name: card.name, mana_cost: card.mana_cost, type_line: card.type_line, oracle_text: card.oracle_text }];

  return (
    <div>
      <PageHeader title={card.name} back={() => navigate(-1)} />
      <div className="grid gap-5 md:grid-cols-[minmax(0,320px)_1fr]">
        <div className="mx-auto w-full max-w-[320px]">
          <CardImage card={card} size="normal" face={face} eager lang={shownLang} />
          {langChoices.length > 1 && (
            <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Picture language">
              {langChoices.map((l) => (
                <button key={l} className="chip" aria-pressed={(shownLang ?? 'en') === l} onClick={() => setPictureLang(l)}>
                  {languageName(l)}
                </button>
              ))}
            </div>
          )}
          {shownLang && shownLang !== 'en' && localized === null && <p className="mt-1 text-xs text-muted">Scryfall has no {languageName(shownLang)} picture of this printing yet, so the English one is shown.</p>}
          {isDfc && (
            <button className="btn mt-2 w-full" onClick={() => setFace(face ? 0 : 1)}>
              <Icon name="flip" size={18} /> Flip to {faces[face ? 0 : 1].name}
            </button>
          )}
        </div>
        <div className="min-w-0">
          {shown.map((f, i) => (
            <div key={i} className="mb-3">
              <div className="flex items-start gap-2">
                <h2 className="flex-1 font-semibold">{f.name}</h2>
                <ManaCost cost={f.mana_cost} />
              </div>
              <div className="text-sm text-muted">{f.type_line}</div>
              {f.oracle_text && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{f.oracle_text}</p>}
            </div>
          ))}
          <div className="mb-4 flex flex-wrap gap-2 text-xs text-muted">
            <span className="rounded bg-raised px-2 py-1">
              {card.set_name} · <span className="uppercase">{card.set}</span> #{card.collector_number}
            </span>
            <span className="rounded bg-raised px-2 py-1 capitalize">{card.rarity}</span>
            <span className="rounded bg-raised px-2 py-1">
              {formatMoney(unitPrice(card, 'nonfoil', settings), settings.currency)} · foil {formatMoney(unitPrice(card, 'foil', settings), settings.currency)}
            </span>
            <a className="rounded bg-raised px-2 py-1 underline" href={`https://scryfall.com/card/${card.set}/${card.collector_number}`} target="_blank" rel="noreferrer">
              Scryfall
            </a>
          </div>
          <PriceTrend card={card} settings={settings} />

          <div className="mb-2 flex items-center gap-2">
            <h3 className="section-title flex-1">
              My copies · {total} · {formatMoney(value, settings.currency)}
            </h3>
            <button className="btn btn-sm" onClick={() => setPullOpen(true)}>
              <Icon name="pull" size={16} /> Add to pull list
            </button>
            <button className="btn btn-sm" onClick={() => setWishOpen(true)}>
              <Icon name="heart" size={16} /> Want
            </button>
            <Link className="btn btn-sm" to={`/add?card=${card.id}`}>
              <Icon name="plus" size={16} /> Add copies
            </Link>
          </div>
          {wishes
            .filter((w) => w.scryfallId === card.id && pullLists.some((p) => p.id === w.locationId && p.kind === 'deck'))
            .map((w) => {
              const deck = pullLists.find((p) => p.id === w.locationId)!;
              return (
                <p key={w.id} className="mb-2 text-sm">
                  <Icon name="deck" size={14} className="-mt-0.5 mr-1 inline text-accent" />
                  Planned for{' '}
                  <Link className="font-medium text-accent underline" to={deckPath(deck)}>
                    {deck.name}
                  </Link>
                  {w.quantity > 1 ? ` (×${w.quantity})` : ''}.
                </p>
              );
            })}
          {wishes.some((w) => w.scryfallId === card.id && !pullLists.some((p) => p.id === w.locationId && p.kind === 'deck')) && (
            <p className="mb-2 text-sm">
              <Icon name="heart" size={14} className="-mt-0.5 mr-1 inline text-accent" />
              On your{' '}
              <Link className="font-medium text-accent underline" to="/wishlist">
                wishlist
              </Link>
              .
            </p>
          )}
          {copies.length === 0 && <p className="text-sm text-muted">You don't own this card.</p>}
          <ul className="flex flex-col gap-2">
            {copies.map((item) => {
              const e = item.entry;
              const otherVersion = e.scryfallId !== id;
              return (
                <li key={e.id} className={`card flex gap-3 p-3 ${otherVersion ? 'border-dashed' : ''}`}>
                  {/* A picture of this copy: the printing (and language) you actually have. */}
                  <Link
                    to={otherVersion ? `/card/${e.scryfallId}` : '#'}
                    onClick={(ev) => !otherVersion && ev.preventDefault()}
                    className="w-14 shrink-0 self-start sm:w-16"
                    aria-label={otherVersion ? `Open this version: ${item.card?.set_name ?? ''} #${item.card?.collector_number ?? ''}` : `${item.name}, this version`}
                    title={otherVersion ? 'A different version from the one shown above: open it' : 'This version'}
                  >
                    <CardImage card={item.card} name={item.name} lang={e.language} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {e.locationType === 'bag' ? <BagLabel label={item.locationLabel} to={locationPath(item)} /> : <LocationChip label={item.locationLabel} to={locationPath(item)} />}
                      <span className="text-xs text-muted">
                        {item.card?.set.toUpperCase()} #{item.card?.collector_number}
                      </span>
                      {otherVersion && (
                        <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[11px] font-semibold text-warn" title={item.card?.set_name}>
                          Other version
                        </span>
                      )}
                      <span className="flex-1" />
                      <div className="flex items-center gap-1">
                        <button className="icon-btn h-9 w-9 border border-line" aria-label="Remove one copy" onClick={() => setEntryQuantity(e.id, e.quantity - 1)}>
                          <Icon name="minus" size={16} />
                        </button>
                        <span className="w-8 text-center font-semibold tabular-nums">{e.quantity}</span>
                        <button className="icon-btn h-9 w-9 border border-line" aria-label="Add one copy" onClick={() => setEntryQuantity(e.id, e.quantity + 1)}>
                          <Icon name="plus" size={16} />
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <select className="select h-9 min-h-[36px] py-0 text-sm" value={e.finish} aria-label="Finish" onChange={(ev) => updateEntry(e.id, { finish: ev.target.value as Entry['finish'] })}>
                        {(['nonfoil', 'foil', 'etched'] as const).map((f) => (
                          <option key={f} value={f}>
                            {FINISH_LABEL[f]}
                          </option>
                        ))}
                      </select>
                      <select className="select h-9 min-h-[36px] py-0 text-sm" value={e.condition} aria-label="Condition" onChange={(ev) => updateEntry(e.id, { condition: ev.target.value as Entry['condition'] })}>
                        {CONDITIONS.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                      <LanguageSelect className="select h-9 min-h-[36px] py-0 text-sm" value={e.language} onChange={(l) => updateEntry(e.id, { language: l })} />
                      <button className="btn btn-sm" onClick={() => setEditItem(item)} title="Change which printing (set, version) this copy is">
                        <Icon name="flip" size={16} /> Printing
                      </button>
                      <span className="text-muted">{formatMoney(unitPrice(item.card, e.finish, settings), settings.currency)} ea</span>
                      <span className="flex-1" />
                      <button className="btn btn-sm" onClick={() => setSellItem(item)} title="Record that you sold it, and what for">
                        <Icon name="trend" size={16} /> Sell
                      </button>
                      {(e.locationType !== 'out' || deckIds.has(e.locationId)) && (
                        <button className="btn btn-sm" onClick={() => setMoveEntry(e)}>
                          <Icon name="move" size={16} /> Move
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-danger"
                        aria-label="Delete these copies"
                        onClick={async () => {
                          await setEntryQuantity(e.id, 0);
                          toast.show({ message: 'Removed', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
                        }}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    </div>
                    <div className="mt-2">
                      <TagEditor entry={e} />
                      <PendingMoveNote entry={e} name={item.name} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {soldHere.length > 0 && (
            <div className="mt-3 rounded-lg border border-line p-3 text-sm">
              <div className="mb-1 flex items-baseline gap-2">
                <h3 className="section-title flex-1">Sold</h3>
                <Link className="text-xs text-accent underline" to="/sold">
                  All sales
                </Link>
              </div>
              <ul className="flex flex-col gap-0.5">
                {soldHere.map((e) => (
                  <li key={e.id} className="text-muted">
                    {e.quantity > 1 ? `${e.quantity}× ` : ''}
                    {cardMap.get(e.scryfallId)?.set.toUpperCase()} {e.finish !== 'nonfoil' ? 'foil ' : ''}for <b className="text-ink">{formatMoney(e.sale!.price, settings.currency)}</b>
                    {e.sale!.dealCards > e.quantity ? ` (part of a ${e.sale!.dealCards}-card deal for ${formatMoney(e.sale!.dealTotal, settings.currency)})` : ''} on {new Date(e.sale!.at).toLocaleDateString()}
                    {e.sale!.note ? ` · ${e.sale!.note}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <PopularWithCard name={card.name} />
        </div>
      </div>
      {editItem && <EntryEditDialog item={editItem} onClose={() => setEditItem(null)} />}
      {sellItem && <SellDialog items={[sellItem]} onClose={() => setSellItem(null)} />}
      {moveEntry && (
        <MoveDialog
          open
          onClose={() => setMoveEntry(null)}
          moves={[{ entryId: moveEntry.id, max: moveEntry.quantity }]}
          excludeBagId={moveEntry.locationType === 'bag' || moveEntry.locationType === 'out' ? moveEntry.locationId : undefined}
        />
      )}
      <AddToPullDialog open={pullOpen} onClose={() => setPullOpen(false)} name={card.name} />
      {wishOpen && <AddWishDialog start={card} onClose={() => setWishOpen(false)} />}
    </div>
  );
}

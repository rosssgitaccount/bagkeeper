import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { NameAutocomplete, PrintingPicker } from './CardSearch';
import { CONDITIONS, type CachedCard, type Condition, type Finish } from '../../db/types';
import { PageHeader } from '../../components/EmptyState';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { LangMark, LanguageSelect } from '../../components/LanguagePicker';
import { FINISH_LABEL, formatMoney, unitPrice } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { languageName } from '../../lib/languages';
import { useCollection } from '../../db/hooks';
import type { ResolvedRow } from '../../scryfall/resolver';
import { useQuickAddList, type QuickAddItem } from './quickAddList';

/**
 * Quick add: pick cards one after another into a list (name → printing → copies, finish, condition,
 * language), then sort the whole list in one go, the same way as an import: one set of instructions
 * for which bag (or the Binder) each card goes in.
 */
export default function QuickAdd() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { settings } = useCollection();
  const [items, setItems] = useQuickAddList();
  const [name, setName] = useState<string | null>(null);
  const [card, setCard] = useState<CachedCard | null>(null);
  const [qty, setQty] = useState(1);
  const [finish, setFinish] = useState<Finish>('nonfoil');
  // Condition and language stay as you set them (a stack of Japanese cards is usually all Japanese).
  const [condition, setCondition] = useState<Condition>('NM');
  const [language, setLanguage] = useState('en');
  const cards = useLiveQuery(async () => new Map((await db.cardCache.bulkGet(items.map((i) => i.cardId))).filter((c): c is CachedCard => Boolean(c)).map((c) => [c.id, c])), [items.map((i) => i.cardId).join(',')]);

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

  const addToList = () => {
    if (!card) return;
    setItems((list) => {
      // The same card, finish, condition and language again: one line with more copies.
      const same = list.find((i) => i.cardId === card.id && i.finish === finish && i.condition === condition && i.language === language);
      if (same) return list.map((i) => (i === same ? { ...i, quantity: i.quantity + qty } : i));
      const item: QuickAddItem = { key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, cardId: card.id, name: card.name, set: card.set, collectorNumber: card.collector_number, quantity: qty, finish, condition, language };
      return [...list, item];
    });
    setCard(null);
    setName(null);
    setQty(1);
    setFinish('nonfoil');
  };

  const total = items.reduce((s, i) => s + i.quantity, 0);
  const value = items.reduce((s, i) => s + (unitPrice(cards?.get(i.cardId), i.finish, settings) ?? 0) * i.quantity, 0);

  const sortList = () => {
    const rows: ResolvedRow[] = items
      .filter((i) => cards?.get(i.cardId))
      .map((i, k) => ({
        row: { line: k + 1, name: i.name, quantity: i.quantity, finish: i.finish, condition: i.condition, language: i.language, setCode: i.set, collectorNumber: i.collectorNumber, scryfallId: i.cardId },
        card: cards!.get(i.cardId),
        status: 'exact',
      }));
    navigate('/import', { state: { quickAddRows: rows } });
  };

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Quick add" back={() => navigate(-1)} />
      <p className="mb-3 text-sm text-muted">Add cards to the list one by one, then sort them all at once into bags (or the Binder) with one set of instructions.</p>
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
                  <CardImage card={card} lang={language} />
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
                <div className="section-title mb-1.5">3 · Copies</div>
                <div className="flex items-center gap-2">
                  <button className="icon-btn border border-line" aria-label="Fewer" onClick={() => setQty(Math.max(1, qty - 1))}>
                    <Icon name="minus" />
                  </button>
                  <input className="input w-16 text-center" type="number" inputMode="numeric" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} aria-label="Copies" />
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
            <details className="text-sm" open={condition !== 'NM' || language !== 'en'}>
              <summary className="cursor-pointer text-muted">
                Condition {condition} · Language {languageName(language)}
              </summary>
              <div className="mt-2 flex gap-2">
                <select className="select" value={condition} onChange={(e) => setCondition(e.target.value as Condition)} aria-label="Condition">
                  {CONDITIONS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <LanguageSelect value={language} onChange={setLanguage} />
              </div>
            </details>
            <button className="btn btn-primary w-full text-base" onClick={addToList}>
              <Icon name="plus" /> Add {qty}× {card.name} to the list
            </button>
          </>
        )}

        <section aria-label="Cards to add">
          <div className="mb-1.5 flex items-baseline gap-2">
            <h2 className="section-title flex-1">
              Your list · {total} card{total === 1 ? '' : 's'}
              {total > 0 && ` · ${formatMoney(value, settings.currency)}`}
            </h2>
            {items.length > 0 && (
              <button className="btn btn-ghost btn-sm" onClick={() => window.confirm('Clear the whole list?') && setItems(() => [])}>
                Clear
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="card p-4 text-sm text-muted">Nothing on the list yet. Cards you add show up here; nothing goes into your collection until you sort the list.</p>
          ) : (
            <ul className="card divide-y divide-line">
              {items.map((i) => {
                const c = cards?.get(i.cardId);
                return (
                  <li key={i.key} className="flex items-center gap-3 px-3 py-2">
                    <div className="w-10 shrink-0">
                      <CardImage card={c} name={i.name} lang={i.language} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{i.name}</span>
                        <FoilMark finish={i.finish} />
                        <LangMark language={i.language} />
                      </div>
                      <div className="truncate text-xs text-muted">
                        <span className="uppercase">{i.set}</span> #{i.collectorNumber}
                        {i.condition !== 'NM' && ` · ${i.condition}`} · {formatMoney(unitPrice(c, i.finish, settings), settings.currency)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button className="icon-btn h-9 w-9 border border-line" aria-label={`One fewer ${i.name}`} onClick={() => setItems((list) => list.map((x) => (x.key === i.key ? { ...x, quantity: x.quantity - 1 } : x)).filter((x) => x.quantity > 0))}>
                        <Icon name="minus" size={16} />
                      </button>
                      <span className="w-6 text-center text-sm font-semibold tabular-nums">{i.quantity}</span>
                      <button className="icon-btn h-9 w-9 border border-line" aria-label={`One more ${i.name}`} onClick={() => setItems((list) => list.map((x) => (x.key === i.key ? { ...x, quantity: x.quantity + 1 } : x)))}>
                        <Icon name="plus" size={16} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {items.length > 0 && (
          <button className="btn btn-primary sticky bottom-[72px] z-10 w-full text-base min-[900px]:bottom-4" onClick={sortList}>
            <Icon name="box" /> {total === 1 ? 'Sort this card…' : `Sort these ${total} cards…`}
          </button>
        )}
      </div>
    </div>
  );
}

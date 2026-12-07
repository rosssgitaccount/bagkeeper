import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { addBinderWishes, createDeck, moveEntries, planDeckCards, planMoves, previewPullInto, pullManyIntoDeck, type PullDest, type PullIntoPreview, type PullSource } from '../../db/repo';
import { undoLast } from '../../db/write';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/FillBar';
import { useToast } from '../../components/Toast';
import { FINISH_LABEL, formatMoney, unitPrice, plural } from '../../lib/format';
import { printingLooks } from '../../lib/printing';
import { CardImage } from '../../components/CardImage';
import { scryfall } from '../../scryfall/client';
import { cacheScryfallCards } from '../../scryfall/cache';
import type { PrintingQuestion } from '../../pull/pullInto';
import { readFileText } from '../../lib/download';
import { copyText } from '../../lib/clipboard';
import { bindersOf } from '../../storage/binders';
import { deckPath, isCube } from '../../decks/cube';
import { resolveDecklist } from '../../decks/resolve';
import { formatMissing, groupPicks } from '../../pull/match';
import { movesOf } from '../../pull/pullInto';

const SOURCES: { value: PullSource; label: string }[] = [
  { value: 'bag', label: 'Bags' },
  { value: 'inbox', label: 'Inbox' },
  { value: 'binder', label: 'Binders' },
];

const NEW_DECK = 'new:deck';
const NEW_CUBE = 'new:cube';

/**
 * Pull a list in: paste (or load) a list of cards, pick a deck, cube or binder, and your copies come out of
 * the bags, Inbox and other binders they're in: moved now, or as Tasks to pull bag by bag. Cards you don't
 * have can go on that deck's or binder's wishlist.
 */
export function PullIntoDialog({ dest: fixed, onClose }: { dest?: PullDest; onClose: () => void }) {
  const { pullLists, settings, cards } = useCollection();
  const toast = useToast();
  const navigate = useNavigate();
  const binders = useMemo(() => bindersOf(settings), [settings]);
  const decks = useMemo(() => pullLists.filter((p) => p.kind === 'deck' && !isCube(p)).sort((a, b) => a.name.localeCompare(b.name)), [pullLists]);
  const cubes = useMemo(() => pullLists.filter((p) => p.kind === 'deck' && isCube(p)).sort((a, b) => a.name.localeCompare(b.name)), [pullLists]);

  const [text, setText] = useState('');
  const [target, setTarget] = useState(fixed ? `${fixed.type}:${fixed.id}` : decks[0] ? `out:${decks[0].id}` : NEW_DECK);
  const [newName, setNewName] = useState('');
  const [sources, setSources] = useState<PullSource[]>(['bag', 'inbox', 'binder']);
  const [exact, setExact] = useState(false);
  const [ignoreBasics, setIgnoreBasics] = useState(false);
  const [preview, setPreview] = useState<PullIntoPreview | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [how, setHow] = useState<'tasks' | 'now'>('tasks');
  const [wishMissing, setWishMissing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const creating = target === NEW_DECK || target === NEW_CUBE;
  const dest: PullDest = creating ? { type: 'out', id: '(new)' } : { type: target.startsWith('binder:') ? 'binder' : 'out', id: target.slice(target.indexOf(':') + 1) };
  const destName = creating ? newName.trim() || (target === NEW_CUBE ? 'New cube' : 'New deck') : dest.type === 'binder' ? (binders.find((b) => b.id === dest.id)?.name ?? 'Binder') : (pullLists.find((p) => p.id === dest.id)?.name ?? 'Deck');
  const kind = dest.type === 'binder' ? 'binder' : target === NEW_CUBE || isCube(pullLists.find((p) => p.id === dest.id) ?? {}) ? 'cube' : 'deck';

  const find = async (chosen: Record<string, string> = {}) => {
    setBusy(true);
    setError(null);
    try {
      setChoices(chosen);
      setPreview(await previewPullInto(text, dest, { exactPrinting: exact, ignoreBasics, sources, choices: chosen }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const moves = preview ? movesOf(preview.picks) : [];
  const picked = moves.reduce((t, m) => t + m.quantity, 0);
  const already = preview?.already.reduce((t, a) => t + a.quantity, 0) ?? 0;
  const missing = preview?.missing.reduce((t, m) => t + m.quantity, 0) ?? 0;
  const toWish = preview?.toWish.reduce((t, m) => t + m.quantity, 0) ?? 0;
  const unanswered = preview?.questions.filter((q) => !q.chosen).length ?? 0;
  // Printings saved before Bagkeeper kept frame details: fetch them so "Old border" etc. can show.
  useEffect(() => {
    const ids = [...new Set((preview?.questions ?? []).flatMap((q) => q.options.map((o) => o.scryfallId)))].filter((id) => !cards.get(id)?.frame);
    if (ids.length) void scryfall.collection(ids.map((id) => ({ id }))).then((r) => cacheScryfallCards(r.data)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);
  const groups = useMemo(() => (preview ? groupPicks(preview.picks, (p) => preview.where.get(p.sourceEntryId) ?? { label: '?', locSort: 1e10 }) : []), [preview]);

  const go = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      let to = dest;
      let path = dest.type === 'binder' ? `/binder/${dest.id}` : deckPath(pullLists.find((p) => p.id === dest.id) ?? { id: dest.id });
      if (creating) {
        const deck = await createDeck({ name: destName, format: target === NEW_CUBE ? 'Cube' : undefined, decklist: text, cards: [], building: true });
        to = { type: 'out', id: deck.id };
        path = deckPath(deck);
      }
      let notFound: string[] = [];
      let wished = 0;
      if (wishMissing && preview.toWish.length) {
        const r = await resolveDecklist(formatMissing(preview.toWish));
        wished = to.type === 'out' ? await planDeckCards(to.id, r.cards) : await addBinderWishes(to.id, r.cards);
        notFound = r.unresolved.map((u) => u.name);
      }
      if (moves.length) {
        if (how === 'now') {
          if (to.type === 'out') await pullManyIntoDeck(to.id, moves);
          else await moveEntries(moves, 'binder', to.id, `Pull ${plural(picked, 'card')} into ${destName}`);
        } else {
          // A deck or cube shows them as planned cards ("In Tasks") until they're ticked off and move in.
          if (to.type === 'out') await planDeckCards(to.id, preview.picks.map((p) => ({ quantity: p.quantity, fields: { scryfallId: p.scryfallId, finish: p.finish, condition: p.condition, language: p.language } })));
          await planMoves(moves, to.type, to.id);
        }
      }
      const parts = [
        moves.length ? (how === 'now' ? `${plural(picked, 'card')} moved into ${destName}` : `${plural(picked, 'card')} added to Tasks: pull them bag by bag, then tick them off there`) : `Nothing to pull for ${destName}`,
        wished ? `${wished} still to get on its wishlist` : '',
        notFound.length ? `not recognised: ${notFound.join(', ')}` : '',
      ].filter(Boolean);
      toast.show({ message: parts.join('; '), tone: notFound.length ? 'warn' : 'success', duration: 9000, action: moves.length ? { label: 'Undo', onClick: async () => void (await undoLast()) } : undefined });
      onClose();
      navigate(how === 'tasks' && moves.length ? '/tasks' : path);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const footer = preview ? (
    <>
      <button className="btn" onClick={() => setPreview(null)} disabled={busy}>
        <Icon name="back" size={16} /> Change list
      </button>
      <button className="btn btn-primary flex-1" disabled={busy || unanswered > 0 || (!moves.length && !(wishMissing && toWish))} onClick={go}>
        {busy ? <Spinner /> : <Icon name="check" size={18} />}{' '}
        {unanswered ? `Choose ${unanswered === 1 ? 'the printing' : `${unanswered} printings`} first` : moves.length ? (how === 'now' ? `Move ${plural(picked, 'card')} in` : `Add ${plural(picked, 'card')} to Tasks`) : `Add ${toWish} to the wishlist`}
      </button>
    </>
  ) : (
    <>
      <button className="btn" onClick={onClose}>
        Cancel
      </button>
      <button className="btn btn-primary flex-1" disabled={busy || !text.trim() || !sources.length} onClick={() => find()}>
        {busy ? <Spinner /> : <Icon name="search" size={18} />} Find my copies
      </button>
    </>
  );

  return (
    <Dialog open onClose={busy ? () => undefined : onClose} wide title={fixed ? `Pull a list into ${destName}` : 'Pull a list in'} footer={footer}>
      {!preview ? (
        <div className="flex flex-col gap-3 text-sm">
          {!fixed && (
            <label className="flex flex-col gap-1 font-medium">
              Put the cards in
              <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
                {decks.length > 0 && (
                  <optgroup label="Decks">
                    {decks.map((d) => (
                      <option key={d.id} value={`out:${d.id}`}>
                        {d.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {cubes.length > 0 && (
                  <optgroup label="Cubes">
                    {cubes.map((d) => (
                      <option key={d.id} value={`out:${d.id}`}>
                        {d.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Binders">
                  {binders.map((b) => (
                    <option key={b.id} value={`binder:${b.id}`}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="New">
                  <option value={NEW_DECK}>A new deck…</option>
                  <option value={NEW_CUBE}>A new cube…</option>
                </optgroup>
              </select>
            </label>
          )}
          {creating && (
            <label className="flex flex-col gap-1 font-medium">
              {target === NEW_CUBE ? 'Cube' : 'Deck'} name
              <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={target === NEW_CUBE ? 'e.g. Pauper cube' : 'e.g. Edgar Markov'} />
            </label>
          )}
          <label className="flex flex-col gap-1 font-medium">
            The list
            <textarea
              className="input min-h-[180px] py-2 font-mono text-sm"
              placeholder={'1 Sol Ring\n4 Lightning Bolt\n1 Blood Crypt (RNA) 245 *F*'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="List of cards"
            />
          </label>
          <label className="btn btn-sm w-fit cursor-pointer">
            <Icon name="import" size={16} /> Load a .txt file
            <input type="file" accept=".txt,.dek,.csv,text/plain" className="hidden" onChange={async (e) => e.target.files?.[0] && setText(await readFileText(e.target.files[0]))} />
          </label>
          <div>
            <div className="mb-1 font-medium">Take copies from</div>
            <div className="flex flex-wrap gap-2">
              {SOURCES.map((s) => (
                <button key={s.value} className="chip" aria-pressed={sources.includes(s.value)} onClick={() => setSources(sources.includes(s.value) ? sources.filter((x) => x !== s.value) : [...sources, s.value])}>
                  {s.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted">Cards in your other decks and cubes are never taken{dest.type === 'binder' ? ", and cards already in this binder count as there" : ''}.</p>
          </div>
          <label className="flex min-h-[40px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={exact} onChange={(e) => setExact(e.target.checked)} />
            Exact printing (only for lines that name a set and number)
          </label>
          <label className="flex min-h-[40px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={ignoreBasics} onChange={(e) => setIgnoreBasics(e.target.checked)} />
            Leave out basic lands
          </label>
          {error && <p className="text-danger">{error}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <p>
            The list has <b>{preview.requested}</b> cards.{' '}
            {already > 0 && (
              <>
                <b>{already}</b> already in {destName}.{' '}
              </>
            )}
            <b>{picked}</b> to pull from your collection{missing ? (
              <>
                , <b>{missing}</b> you don't have
              </>
            ) : null}
            .
          </p>

          {preview.questions.length > 0 && (
            <section className="flex flex-col gap-3 rounded-lg border border-accent/60 bg-accent/5 p-3">
              <div>
                <h3 className="font-semibold">Which printing?</h3>
                <p className="text-xs text-muted">You have more than one printing of {preview.questions.length === 1 ? 'this card' : 'these cards'} and the list doesn't say which. Pick the one to pull.</p>
              </div>
              {preview.questions.map((q) => (
                <PrintingChoice key={q.key} q={q} busy={busy} onChoose={(pk) => void find({ ...choices, [q.key]: pk })} />
              ))}
            </section>
          )}

          {groups.length > 0 && (
            <section>
              <h3 className="section-title mb-1">Where they are (in walking order)</h3>
              <ul className="card max-h-[40dvh] divide-y divide-line overflow-y-auto">
                {groups.map((g) => (
                  <li key={`${g.locationType}:${g.locationId}`} className="px-3 py-2">
                    <div className="font-mono text-xs font-bold">{g.label}</div>
                    <ul className="mt-0.5">
                      {g.picks.map((p) => (
                        <li key={p.id} className="flex gap-2">
                          <span className="w-8 text-right tabular-nums text-muted">{p.quantity}×</span>
                          <span className="flex-1">
                            {p.name}
                            <span className="text-muted">
                              {' '}
                              · {cards.get(p.scryfallId)?.set.toUpperCase()} #{cards.get(p.scryfallId)?.collector_number}
                            </span>
                            {p.finish !== 'nonfoil' && <span className="text-muted"> · {FINISH_LABEL[p.finish]}</span>}
                            {p.language !== 'en' && <span className="text-muted uppercase"> · {p.language}</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {preview.missing.length > 0 && (
            <section className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <h3 className="section-title flex-1">You don't have</h3>
                <button
                  className="btn btn-sm"
                  onClick={async () => toast.show({ message: (await copyText(formatMissing(preview.missing))) ? 'Missing cards copied' : "Couldn't copy", tone: 'success' })}
                >
                  <Icon name="copy" size={14} /> Copy
                </button>
              </div>
              <p className="text-muted">{preview.missing.map((m) => `${m.quantity} ${m.name}`).join(', ')}</p>
              {preview.inDecks.length > 0 && <p className="text-xs text-muted">You have some in other decks or cubes (not taken): {preview.inDecks.join(', ')}.</p>}
              {toWish > 0 ? (
                <label className="flex min-h-[40px] items-center gap-2">
                  <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={wishMissing} onChange={(e) => setWishMissing(e.target.checked)} />
                  Add the {toWish} I don't have to the wishlist for {destName}
                  {kind !== 'binder' ? ` (planned cards of the ${kind})` : ''}
                </label>
              ) : (
                <p className="text-xs text-muted">They're already on the wishlist for {destName}.</p>
              )}
            </section>
          )}

          {moves.length > 0 && (
            <div>
              <div className="mb-1 font-medium">How</div>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How">
                <button type="button" role="radio" aria-checked={how === 'tasks'} className={`rounded-lg border p-2 text-left ${how === 'tasks' ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={() => setHow('tasks')}>
                  <div className="font-semibold">Add them to Tasks</div>
                  <div className="text-xs text-muted">Pull them bag by bag when you're ready and tick them off in Tasks; until then they stay where they are.</div>
                </button>
                <button type="button" role="radio" aria-checked={how === 'now'} className={`rounded-lg border p-2 text-left ${how === 'now' ? 'border-accent bg-accent/10' : 'border-line hover:bg-raised'}`} onClick={() => setHow('now')}>
                  <div className="font-semibold">I'm pulling them now</div>
                  <div className="text-xs text-muted">
                    They move into {destName} right away{kind !== 'binder' ? ` (they remember their bag, for taking the ${kind} apart later)` : ''}.
                  </div>
                </button>
              </div>
            </div>
          )}
          {!moves.length && !missing && <p className="text-ok">Everything on the list is already in {destName}.</p>}
          {error && <p className="text-danger">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}

/** One card the list doesn't pin down: your printings of it, as pictures to tap. */
function PrintingChoice({ q, busy, onChoose }: { q: PrintingQuestion; busy: boolean; onChoose: (printKey: string) => void }) {
  const { cards, settings } = useCollection();
  const picked = q.options.find((o) => o.key === q.chosen);
  return (
    <div>
      <div className="mb-1.5 text-sm font-medium">
        {q.name}
        {q.need > 1 ? ` ×${q.need}` : ''}
        {!q.chosen && <span className="ml-2 text-xs font-semibold uppercase text-warn">Pick one</span>}
        {picked && picked.quantity < q.need && <span className="ml-2 text-xs text-muted">(you have {picked.quantity} of that one: the rest come from your others)</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={`Which ${q.name}`}>
        {q.options.map((o) => {
          const c = cards.get(o.scryfallId);
          const looks = printingLooks(c);
          const price = unitPrice(c, o.finish, settings);
          const on = q.chosen === o.key;
          return (
            <button
              key={o.key}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy}
              className={`flex flex-col gap-1 rounded-lg border p-1.5 text-left text-xs ${on ? 'border-accent bg-accent/15 ring-2 ring-accent' : 'border-line hover:bg-raised'}`}
              onClick={() => onChoose(o.key)}
            >
              <CardImage card={c} name={q.name} size="small" lang={o.language} />
              <span className="font-semibold">
                {c?.set.toUpperCase()} #{c?.collector_number}
              </span>
              <span className="text-muted">{c?.set_name}</span>
              <span>
                {FINISH_LABEL[o.finish]}
                {o.language !== 'en' ? ` · ${o.language.toUpperCase()}` : ''}
                {looks ? ` · ${looks}` : ''}
              </span>
              <span className="text-muted">
                ×{o.quantity} · {o.where.slice(0, 2).join(', ')}
                {o.where.length > 2 ? '…' : ''}
                {price != null ? ` · ${formatMoney(price, settings.currency)}` : ''}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

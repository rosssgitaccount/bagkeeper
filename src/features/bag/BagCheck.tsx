import { useEffect, useMemo, useRef, useState } from 'react';
import { CardImage } from '../../components/CardImage';
import { FoilMark } from '../../components/FoilMark';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useCollection, useOnline } from '../../db/hooks';
import { editCopies, markEntriesChecked, moveStackNextTo, removeOneCopy } from '../../db/repo';
import { findTwin } from '../../storage/grouping';
import { undoLast } from '../../db/write';
import { CONDITIONS, FINISHES, type Entry } from '../../db/types';
import { LangMark, LanguageButtons } from '../../components/LanguagePicker';
import { languageName } from '../../lib/languages';
import { FINISH_LABEL, formatMoney, unitPrice, usdPrice } from '../../lib/format';
import type { SearchItem } from '../../search/matcher';
import { PrintingPicker } from '../import/CardSearch';
import { matchPrinting, useVoiceCommands, type VoiceCommand } from './voice';
import { valueFlag } from '../../storage/binder';
import { scryfall } from '../../scryfall/client';
import type { ScryfallCard } from '../../scryfall/types';
import { cacheScryfallCards } from '../../scryfall/cache';

/** True on wide screens (PC), where the checker uses two columns and always lists the versions. */
function useWide(): boolean {
  const query = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const update = () => setWide(m.matches);
    m.addEventListener('change', update);
    return () => m.removeEventListener('change', update);
  }, []);
  return wide;
}

interface Slide {
  item: SearchItem;
  /** Which copy of the stack this slide shows (1-based). */
  copy: number;
  /** Position in the bag (1 = front). */
  pos: number;
}

/**
 * Flip through a bag one physical card at a time, in bag order, and fix the version, finish,
 * condition or language of each card as you go. Changes save immediately.
 */
export function BagCheck({
  items,
  label,
  onClose,
  onFinished,
  entryIds,
}: {
  items: SearchItem[];
  label: string;
  onClose: () => void;
  onFinished?: () => void;
  /** Only check these stacks (e.g. the unchecked ones, or a range of positions). */
  entryIds?: string[];
}) {
  const { settings } = useCollection();
  const online = useOnline();
  const toast = useToast();
  const [index, setIndex] = useState(0);
  const [picking, setPicking] = useState(false);
  const [pickerFilter, setPickerFilter] = useState('');
  const wide = useWide();
  const [allCopies, setAllCopies] = useState(false);
  const [busy, setBusy] = useState(false);
  // Stacks split off during this session ("change this card") stay in the session.
  const [extraIds, setExtraIds] = useState<string[]>([]);
  const touchX = useRef<number | null>(null);
  // Printings per card name, so codes said on their own don't refetch them every time.
  const printsCache = useRef(new Map<string, ScryfallCard[]>());
  // Keeping the same card together: stacks you chose to leave where they are, cards you set aside
  // (to go behind another copy further back), and where to continue after a move.
  const [leftAlone, setLeftAlone] = useState<Set<string>>(new Set());
  const [aside, setAside] = useState<{ id: string; name: string; twinId: string; merged: boolean }[]>([]);
  const [jump, setJump] = useState<{ to: string | null } | null>(null);

  const allSlides: Slide[] = useMemo(() => {
    const out: Slide[] = [];
    for (const item of items) for (let c = 1; c <= item.entry.quantity; c++) out.push({ item, copy: c, pos: out.length + 1 });
    return out;
  }, [items]);
  const slides = useMemo(() => {
    if (!entryIds) return allSlides;
    const keep = new Set([...entryIds, ...extraIds]);
    return allSlides.filter((s) => keep.has(s.item.entry.id));
  }, [allSlides, entryIds, extraIds]);
  const bagTotal = allSlides.length;
  const total = slides.length;
  // After a card moved, carry on with the card that was next (its index may have shifted).
  useEffect(() => {
    if (!jump) return;
    const k = jump.to ? slides.findIndex((sl) => sl.item.entry.id === jump.to) : -1;
    setIndex(k >= 0 ? k : Math.max(0, Math.min(index, slides.length - 1)));
    setJump(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides]);
  const at = Math.min(index, Math.max(0, total - 1));
  const slide = slides[at];

  // A stack counts as checked once you move past its last copy in this session.
  const markPassed = () => {
    const cur = slides[at];
    const nxt = slides[at + 1];
    if (cur && (!nxt || nxt.item.entry.id !== cur.item.entry.id)) void markEntriesChecked([cur.item.entry.id]);
  };

  const go = (d: number) => {
    if (d > 0) markPassed();
    // Past a card that set-aside cards were waiting for: they're in place now.
    if (d > 0 && slides[at]) setAside((list) => list.filter((a) => a.twinId !== slides[at].item.entry.id || slides[at + 1]?.item.entry.id === a.twinId));
    setPicking(false);
    setPickerFilter('');
    setAllCopies(false);
    setIndex((i) => Math.max(0, Math.min(total - 1, i + d)));
  };

  // Voice and keyboard both end up here; it is re-pointed at the current card on every render.
  const command = useRef<(cmd: VoiceCommand) => void>(() => undefined);
  const voice = useVoiceCommands((cmd) => command.current(cmd));

  useEffect(() => {
    const KEYS: Record<string, VoiceCommand> = {
      ArrowRight: { type: 'next' },
      ' ': { type: 'next' },
      Enter: { type: 'next' },
      ArrowLeft: { type: 'prev' },
      Backspace: { type: 'prev' },
      f: { type: 'finish', finish: 'foil' },
      n: { type: 'finish', finish: 'nonfoil' },
      e: { type: 'finish', finish: 'etched' },
      '1': { type: 'condition', condition: 'NM' },
      '2': { type: 'condition', condition: 'LP' },
      '3': { type: 'condition', condition: 'MP' },
      '4': { type: 'condition', condition: 'HP' },
      '5': { type: 'condition', condition: 'DMG' },
      v: { type: 'version' },
      s: { type: 'aside' },
      l: { type: 'leave' },
      Delete: { type: 'remove' },
    };
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') return onClose();
      if (e.key === 'm') {
        e.preventDefault();
        return voice.listening ? voice.stop() : voice.start();
      }
      if (e.key === 'a') {
        e.preventDefault();
        return setAllCopies((v) => !v);
      }
      if (e.key === 'j') {
        // J flips between Japanese and English, the most common pair.
        e.preventDefault();
        return command.current({ type: 'language', language: slides[Math.min(index, slides.length - 1)]?.item.entry.language === 'ja' ? 'en' : 'ja' });
      }
      const cmd = KEYS[e.key];
      if (!cmd) return;
      // Don't let Space/Enter also "click" whichever button was clicked last.
      e.preventDefault();
      if (target?.tagName === 'BUTTON') target.blur();
      command.current(cmd);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!slide) return null;
  const { item } = slide;
  const flag = valueFlag(item.card, slide.item.entry.finish, settings);
  const price = usdPrice(item.card, slide.item.entry.finish);
  const e = item.entry;
  const stack = e.quantity;

  const apply = async (patch: Partial<Pick<Entry, 'scryfallId' | 'finish' | 'condition' | 'language'>>, what: string) => {
    setBusy(true);
    try {
      // "This card" changes the copy on screen, which keeps its place in the bag.
      const ids = await editCopies(e.id, allCopies ? stack : 1, patch, slide.copy);
      const fresh = ids.filter((id) => id !== e.id);
      if (fresh.length) setExtraIds((x) => [...x, ...fresh]);
      toast.show({
        message: `${item.name}: ${what}${stack > 1 ? (allCopies ? ` (all ${stack})` : ' (this card)') : ''}`,
        tone: 'success',
        action: { label: 'Undo', onClick: async () => void (await undoLast()) },
      });
    } finally {
      setBusy(false);
    }
  };

  // Same card elsewhere in this bag (any printing), unless you chose to leave this one where it is.
  const twin = leftAlone.has(e.id) ? null : findTwin(items, e.id);
  const posOf = (id: string, last = false) => {
    const list = allSlides.filter((sl) => sl.item.entry.id === id);
    return (last ? list[list.length - 1] : list[0])?.pos ?? 0;
  };
  const waiting = aside.filter((a) => a.twinId === e.id);
  const moveToTwin = async () => {
    if (!twin) return;
    setBusy(true);
    try {
      const k = items.findIndex((x) => x.entry.id === e.id);
      const nextId = items[k + 1]?.entry.id ?? null;
      const twinPos = posOf(twin.twin.entry.id, true);
      const result = await moveStackNextTo(e.id, twin.twin.entry.id);
      if (!result) return;
      const merged = result === twin.twin.entry.id;
      const what = stack > 1 ? `these ${stack} ${item.name}` : item.name;
      if (twin.direction === 'later') {
        setAside((list) => [...list, { id: result, name: what, twinId: twin.twin.entry.id, merged }]);
        toast.show({ message: `Set aside: ${what}. It goes right behind the other ${twin.twin.name} (now #${twinPos - stack}) when you get there.`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      } else {
        toast.show({ message: `✓ ${what} now sits right behind #${twinPos} (it's #${twinPos + 1}${stack > 1 ? `–${twinPos + stack}` : ''}).`, tone: 'success', action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
      }
      setJump({ to: nextId });
    } finally {
      setBusy(false);
    }
  };

  const finish = () => {
    markPassed();
    voice.stop();
    onFinished?.();
    onClose();
  };

  // "version M19": find that printing of this card and switch to it.
  const chooseSpokenVersion = async (spoken: string, implicit = false) => {
    const current = item.card;
    if (!current) return;
    setBusy(true);
    try {
      const cached = printsCache.current.get(current.name);
      const prints = cached ?? (await scryfall.printsCached(current.name));
      if (!cached) printsCache.current.set(current.name, prints);
      const match = matchPrinting(spoken, prints, { strict: implicit, preferSet: current.set });
      // A code said without "version" that matches nothing is just ignored (it may be other speech).
      if (!match && implicit) return;
      if (!match) {
        setPickerFilter(spoken.replace(/\s+/g, ''));
        setPicking(true);
        toast.show({ message: `No version of ${current.name} matches “${spoken}”. Pick it below.`, tone: 'warn' });
        return;
      }
      const [c] = await cacheScryfallCards([match]);
      if (c.id === current.id) toast.show({ message: `Already ${c.set.toUpperCase()} #${c.collector_number}` });
      else {
        setBusy(false);
        await apply({ scryfallId: c.id }, `${c.set.toUpperCase()} #${c.collector_number} (${c.set_name})`);
      }
    } catch {
      toast.show({ message: "Couldn't load this card's versions.", tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const removeThis = async () => {
    setBusy(true);
    try {
      await removeOneCopy([e.id]);
      toast.show({ message: `Removed this ${item.name}${stack > 1 ? ` (${stack - 1} left)` : ''}`, action: { label: 'Undo', onClick: async () => void (await undoLast()) } });
    } finally {
      setBusy(false);
    }
  };

  command.current = (cmd) => {
    if (busy && cmd.type !== 'next' && cmd.type !== 'prev') return;
    switch (cmd.type) {
      case 'next':
        if (at < total - 1) go(1);
        else finish();
        break;
      case 'done':
        // "Done, it's behind #N" when the same card earlier in the bag is waiting for this one.
        if (twin && twin.direction === 'earlier') void moveToTwin();
        else if (at === total - 1) finish();
        break;
      case 'aside':
        if (twin) void moveToTwin();
        break;
      case 'leave':
        if (twin) setLeftAlone((x) => new Set([...x, e.id]));
        break;
      case 'prev':
        go(-1);
        break;
      case 'finish':
        if (e.finish !== cmd.finish) void apply({ finish: cmd.finish }, FINISH_LABEL[cmd.finish].toLowerCase());
        break;
      case 'condition':
        if (e.condition !== cmd.condition) void apply({ condition: cmd.condition }, cmd.condition);
        break;
      case 'language':
        if (e.language !== cmd.language) void apply({ language: cmd.language }, languageName(cmd.language));
        break;
      case 'scope':
        setAllCopies(cmd.all);
        break;
      case 'remove':
        void removeThis();
        break;
      case 'version':
        if (!online || !item.card) break;
        if (cmd.spoken) void chooseSpokenVersion(cmd.spoken, !!cmd.implicit);
        else setPicking(true);
        break;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={`Check cards in ${label}`}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="label-tag text-sm">{label}</span>
        <span className="flex-1 text-sm text-muted tabular-nums">
          Card {slide.pos} of {bagTotal}
          {entryIds && ` · ${at + 1} of ${total} to check`}
        </span>
        {voice.supported && (
          <button
            className={`btn btn-sm ${voice.listening ? 'btn-primary' : ''}`}
            aria-pressed={voice.listening}
            onClick={() => (voice.listening ? voice.stop() : voice.start())}
            title="Voice commands (M)"
          >
            <Icon name="mic" size={16} /> {voice.listening ? (voice.live ? 'Listening' : 'Reconnecting…') : 'Voice'}
          </button>
        )}
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="h-1 bg-raised">
        <div className="h-full bg-accent" style={{ width: `${((at + 1) / total) * 100}%` }} />
      </div>
      {(voice.listening || voice.error) && (
        <div className="border-b border-line bg-raised/60 px-3 py-1.5 text-xs" role="status">
          {voice.error ? (
            <span className="text-warn">{voice.error}</span>
          ) : (
            <>
              <span className={`mr-1 inline-block h-2 w-2 rounded-full align-middle ${voice.live ? 'animate-pulse bg-danger' : 'bg-muted'}`} aria-hidden="true" />
              {voice.live ? 'Say any button: ' : 'Microphone reconnecting… '}
              <b>Next</b> (or <b>yes</b>, <b>okay</b>, <b>yeah</b>…), <b>Previous</b>/<b>back</b>, <b>Normal</b>, <b>Foil</b>, <b>Etched</b>, <b>NM</b>, <b>LP</b>, <b>MP</b>, <b>HP</b>, <b>DMG</b>, a language (<b>English</b>, <b>Japanese</b>, <b>German</b>…), <b>Change this card</b>, <b>Change all</b>, <b>Change version</b>, <b>Set aside</b> / <b>it's behind</b> and <b>Leave it here</b> (when the same card is elsewhere in the bag), <b>Remove this card</b>, <b>Done</b>, <b>stop</b>. Say a set code or number to switch version: <b>M19</b>, <b>146 of 280</b>.
              {voice.lastAction && Date.now() - voice.lastAction.at < 4000 && (
                <span key={voice.lastAction.at} className="ml-1 rounded bg-accent px-1.5 py-0.5 font-semibold text-black">✓ {voice.lastAction.text}</span>
              )}
              {voice.heard && <span className="ml-1 text-muted">Heard: “{voice.heard}”</span>}
            </>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-md gap-3 px-4 py-3 lg:max-w-7xl lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-8 lg:py-6">
          <div className="flex flex-col gap-3 lg:sticky lg:top-0 lg:self-start">
          <div
            className={`relative mx-auto w-full max-w-[min(100%,40dvh)] rounded-[4.75%] lg:max-w-none ${
              // A highlighted price frames the whole card, so it stands out at a glance.
              flag?.kind === 'binder'
                ? 'ring-[6px] ring-danger ring-offset-2 ring-offset-bg shadow-[0_0_28px_6px_rgba(239,68,68,0.55)]'
                : flag?.kind === 'sleeve'
                  ? 'ring-[6px] ring-sky-500 ring-offset-2 ring-offset-bg shadow-[0_0_28px_6px_rgba(14,165,233,0.55)]'
                  : ''
            }`}
            onTouchStart={(ev) => (touchX.current = ev.touches[0].clientX)}
            onTouchEnd={(ev) => {
              if (touchX.current == null) return;
              const dx = ev.changedTouches[0].clientX - touchX.current;
              touchX.current = null;
              if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
            }}
          >
            <CardImage card={item.card} name={item.name} size="normal" eager lang={item.entry.language} />
            <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-sm font-bold text-white">#{slide.pos}</span>
            <span className="absolute bottom-2 left-2 flex items-center gap-1">
              <FoilMark finish={e.finish} className="text-xs" />
              <LangMark language={e.language} className="px-1.5 py-0.5 text-sm" />
            </span>
            {stack > 1 && (
              <span className="absolute right-2 top-2 rounded bg-warn px-1.5 py-0.5 text-sm font-bold text-black shadow">×{stack} in a row</span>
            )}
            {price != null && (
              <span
                className={`absolute bottom-2 right-2 rounded px-2 py-1 font-bold shadow ${flag?.kind === 'binder' ? 'bg-danger text-base text-white' : flag?.kind === 'sleeve' ? 'bg-sky-500 text-base text-white' : 'bg-black/75 text-sm text-white'}`}
                title="TCGplayer market price"
              >
                ${price.toFixed(2)}
              </span>
            )}
          </div>

          <div className="text-center">
            <div className="text-lg font-semibold">{item.name}</div>
            <div className="text-sm text-muted">
              {item.card?.set_name} · {item.card?.set.toUpperCase()} #{item.card?.collector_number} · {formatMoney(unitPrice(item.card, e.finish, settings), settings.currency)}
            </div>
          </div>
          {flag?.kind === 'binder' && (
            <div className="rounded-lg border-2 border-danger bg-danger/15 p-3 text-sm" role="note">
              <div className="font-bold text-danger">💰 Worth ${flag.price.toFixed(2)}: this belongs in the Binder</div>
              <div className="mt-1">It's over your ${settings.binderThreshold.toFixed(2)} binder amount. Pull it out and add it from the Binder page (To pull).</div>
            </div>
          )}
          {stack > 1 && (
            <div className="rounded-lg border-2 border-warn bg-warn/15 p-3 text-sm" role="note">
              {slide.copy === 1 ? (
                <>
                  <div className="font-bold text-warn">
                    ⚠ {stack}× {item.name} in a row
                  </div>
                  <div className="mt-1">
                    The next {stack - 1 === 1 ? 'card' : `${stack - 1} cards`} should also be {item.name}. If {stack - 1 === 1 ? 'it isn’t' : 'they aren’t'}, find the other {stack - 1 === 1 ? 'copy' : 'copies'} in this bag and <b>bring {stack - 1 === 1 ? 'it' : 'them'} to the front</b>, right behind this one.
                  </div>
                </>
              ) : (
                <div className="font-bold text-warn">
                  Copy {slide.copy} of {stack}: {item.name}
                  {slide.copy === stack ? ' (last one)' : ''}
                </div>
              )}
            </div>
          )}
          {waiting.length > 0 && slide.copy === stack && (
            <div className="rounded-lg border-2 border-accent bg-accent/15 p-3 text-sm" role="status">
              <div className="font-bold text-accent">📥 Put the {waiting.length > 1 || waiting.some((w) => w.name.startsWith('these ')) ? 'cards' : 'card'} you set aside here</div>
              <div className="mt-1">
                {waiting.map((a) => a.name).join(', ')}: right behind this card{waiting.some((a) => a.merged) ? ' (the same printing, so it joins this stack)' : ''}, as #{slide.pos + 1}. The next card on screen is {waiting.length > 1 ? 'the first of them' : 'it'}.
              </div>
            </div>
          )}
          {twin && (
            <div className="rounded-lg border-2 border-sky-500 bg-sky-500/10 p-3 text-sm" role="note">
              {twin.direction === 'earlier' ? (
                <>
                  <div className="font-bold text-sky-400">↩ Same card at #{posOf(twin.twin.entry.id, true)}</div>
                  <div className="mt-1">
                    #{posOf(twin.twin.entry.id, true)} is also {twin.twin.name} ({twin.twin.card?.set.toUpperCase()} #{twin.twin.card?.collector_number}). Take {stack > 1 ? `these ${stack}` : 'this card'} out and put {stack > 1 ? 'them' : 'it'} right behind it, so the same cards sit together.
                  </div>
                </>
              ) : (
                <>
                  <div className="font-bold text-sky-400">↪ Same card further back, at #{posOf(twin.twin.entry.id)}</div>
                  <div className="mt-1">
                    #{posOf(twin.twin.entry.id)} is also {twin.twin.name} ({twin.twin.card?.set.toUpperCase()} #{twin.twin.card?.collector_number}). Take {stack > 1 ? `these ${stack}` : 'this card'} out and <b>set {stack > 1 ? 'them' : 'it'} aside</b>; when you get to #{posOf(twin.twin.entry.id)}, you'll be told to put {stack > 1 ? 'them' : 'it'} right behind it.
                  </div>
                </>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => void moveToTwin()}>
                  {twin.direction === 'earlier' ? `Done, it's behind #${posOf(twin.twin.entry.id, true)}` : 'Set aside'}
                </button>
                <button className="btn btn-sm" onClick={() => setLeftAlone((x) => new Set([...x, e.id]))}>
                  Leave it here
                </button>
              </div>
            </div>
          )}
          </div>

          <div className="flex min-w-0 flex-col gap-3">

          {stack > 1 && (
            <div className="flex gap-2 text-sm" role="radiogroup" aria-label="Apply changes to">
              <button role="radio" aria-checked={!allCopies} className={`btn btn-sm flex-1 ${!allCopies ? 'btn-primary' : ''}`} onClick={() => setAllCopies(false)}>
                Change this card
              </button>
              <button role="radio" aria-checked={allCopies} className={`btn btn-sm flex-1 ${allCopies ? 'btn-primary' : ''}`} onClick={() => setAllCopies(true)}>
                Change all {stack}
              </button>
            </div>
          )}

          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Finish</div>
            <div className="flex gap-2" role="radiogroup" aria-label="Finish">
              {FINISHES.map((f) => (
                <button
                  key={f}
                  role="radio"
                  aria-checked={e.finish === f}
                  disabled={busy}
                  className={`btn flex-1 ${e.finish === f ? 'btn-primary' : ''}`}
                  onClick={() => e.finish !== f && void apply({ finish: f }, FINISH_LABEL[f].toLowerCase())}
                >
                  {f !== 'nonfoil' && <span aria-hidden="true">✦</span>} {FINISH_LABEL[f]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Condition</div>
            <div className="flex gap-1.5" role="radiogroup" aria-label="Condition">
              {CONDITIONS.map((c) => (
                <button
                  key={c}
                  role="radio"
                  aria-checked={e.condition === c}
                  disabled={busy}
                  className={`btn btn-sm flex-1 px-1 ${e.condition === c ? 'btn-primary' : ''}`}
                  onClick={() => e.condition !== c && void apply({ condition: c }, c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Language</div>
            <LanguageButtons value={e.language} disabled={busy} onChange={(l) => void apply({ language: l }, languageName(l))} />
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Version</div>
              {wide ? (
                <div className="flex min-h-[44px] items-center text-sm">
                  <span className="truncate">
                    <b>{item.card?.set.toUpperCase()}</b> #{item.card?.collector_number} · {item.card?.set_name}
                  </span>
                </div>
              ) : (
                <button className="btn w-full" disabled={!online || !item.card} onClick={() => setPicking((p) => !p)}>
                  {picking ? 'Hide versions' : 'Change version…'}
                </button>
              )}
            </div>
          </div>
          {!online && <p className="text-xs text-warn">Changing the version needs a connection.</p>}
          <button
            className="btn btn-sm btn-danger self-start"
            disabled={busy}
            onClick={() => void removeThis()}
          >
            <Icon name="trash" size={16} /> Remove this card
          </button>
          {(picking || wide) && item.card && (
            <div>
              {wide && <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">All versions: click one to switch</div>}
              <PrintingPicker
                key={`${item.card.oracle_id ?? item.card.name}-${pickerFilter}`}
                name={item.card.name}
                selectedId={item.card.id}
                initialFilter={pickerFilter}
                gridClassName={wide ? 'lg:grid-cols-5 xl:grid-cols-6 lg:max-h-[58dvh]' : undefined}
                onPick={(c) => {
                  setPicking(false);
                  if (c.id !== item.card?.id) void apply({ scryfallId: c.id }, `${c.set.toUpperCase()} #${c.collector_number}`);
                }}
              />
            </div>
          )}
          </div>
        </div>
      </div>

      <p className="hidden border-t border-line px-4 pt-2 text-center text-xs text-muted sm:block">
        Keys: <b>Space</b> or <b>→</b> next · <b>←</b> back · <b>F</b> foil · <b>N</b> normal · <b>E</b> etched · <b>1–5</b> NM/LP/MP/HP/DMG · <b>J</b> Japanese/English · <b>A</b> all copies · <b>V</b> version · <b>S</b> set aside · <b>L</b> leave it here · <b>Delete</b> remove this card · <b>M</b> voice
      </p>
      <div className="flex gap-2 border-t border-line bg-bg px-4 py-3 sm:border-t-0 lg:mx-auto lg:w-full lg:max-w-3xl" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <button className="btn flex-1" disabled={at === 0} onClick={() => go(-1)}>
          <Icon name="back" size={18} /> Previous
        </button>
        {at < total - 1 ? (
          <button className="btn btn-primary flex-[2]" onClick={() => go(1)}>
            Next <Icon name="next" size={18} />
          </button>
        ) : (
          <button
            className="btn btn-primary flex-[2]"
            onClick={finish}
          >
            <Icon name="check" size={18} /> Done
          </button>
        )}
      </div>
    </div>
  );
}

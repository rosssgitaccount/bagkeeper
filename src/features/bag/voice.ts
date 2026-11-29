// Voice commands for checking a bag card by card ("next", "foil", "lightly played", ...).
import { useEffect, useRef, useState } from 'react';
import type { Condition, Finish } from '../../db/types';

export type VoiceCommand =
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'finish'; finish: Finish }
  | { type: 'condition'; condition: Condition }
  | { type: 'scope'; all: boolean }
  | { type: 'version'; spoken?: string }
  | { type: 'done' }
  | { type: 'remove' }
  | { type: 'stop' };

// Every button in the card checker answers to its own label, plus a few natural alternatives.
// Sorted longest first (below) so "non foil" wins over "foil" and "remove this card" over "this card".
const PHRASES: [string, VoiceCommand][] = [
  // buttons: Previous / Next / Done
  ['previous', { type: 'prev' }],
  ['previews', { type: 'prev' }],
  ['preview', { type: 'prev' }],
  ['pervious', { type: 'prev' }],
  ['prior', { type: 'prev' }],
  // buttons: Change this card / Change all N
  ['change this card', { type: 'scope', all: false }],
  ['change all', { type: 'scope', all: true }],
  // button: Remove this card
  ['remove this card', { type: 'remove' }],
  ['remove card', { type: 'remove' }],
  ['remove', { type: 'remove' }],
  ['delete', { type: 'remove' }],
  // buttons: NM LP MP HP DMG, said as letters
  ['n m', { type: 'condition', condition: 'NM' }],
  ['l p', { type: 'condition', condition: 'LP' }],
  ['m p', { type: 'condition', condition: 'MP' }],
  ['h p', { type: 'condition', condition: 'HP' }],
  ['d m g', { type: 'condition', condition: 'DMG' }],
  ['dmg', { type: 'condition', condition: 'DMG' }],
  ['etch', { type: 'finish', finish: 'etched' }],
  // common mishearings of next
  ['text', { type: 'next' }],
  ['nest', { type: 'next' }],
  ['next one', { type: 'next' }],
  ['lightly played', { type: 'condition', condition: 'LP' }],
  ['moderately played', { type: 'condition', condition: 'MP' }],
  ['heavily played', { type: 'condition', condition: 'HP' }],
  ['near mint', { type: 'condition', condition: 'NM' }],
  ['non foil', { type: 'finish', finish: 'nonfoil' }],
  ['not foil', { type: 'finish', finish: 'nonfoil' }],
  ['no foil', { type: 'finish', finish: 'nonfoil' }],
  ['go back', { type: 'prev' }],
  ['this card', { type: 'scope', all: false }],
  ['this one', { type: 'scope', all: false }],
  ['all copies', { type: 'scope', all: true }],
  ['stop listening', { type: 'stop' }],
  ['change version', { type: 'version' }],
  ['next', { type: 'next' }],
  ['nexts', { type: 'next' }],
  ['necks', { type: 'next' }],
  ['neck', { type: 'next' }],
  ['good', { type: 'next' }],
  ['yes', { type: 'next' }],
  // Hidden alternatives to "next" (not shown in the on-screen list): alternating "yup" and "next"
  // keeps each word distinct, so repeated commands are never merged.
  ['yup', { type: 'next' }],
  ['yep', { type: 'next' }],
  ['yeah', { type: 'next' }],
  ['yap', { type: 'next' }],
  ['up', { type: 'next' }],
  ['okay', { type: 'next' }],
  ['ok', { type: 'next' }],
  ['skip', { type: 'next' }],
  ['back', { type: 'prev' }],
  ['nonfoil', { type: 'finish', finish: 'nonfoil' }],
  ['normal', { type: 'finish', finish: 'nonfoil' }],
  ['regular', { type: 'finish', finish: 'nonfoil' }],
  ['foil', { type: 'finish', finish: 'foil' }],
  ['foiled', { type: 'finish', finish: 'foil' }],
  ['foils', { type: 'finish', finish: 'foil' }],
  ['etched', { type: 'finish', finish: 'etched' }],
  ['mint', { type: 'condition', condition: 'NM' }],
  ['nm', { type: 'condition', condition: 'NM' }],
  ['light', { type: 'condition', condition: 'LP' }],
  ['lp', { type: 'condition', condition: 'LP' }],
  ['moderate', { type: 'condition', condition: 'MP' }],
  ['played', { type: 'condition', condition: 'MP' }],
  ['mp', { type: 'condition', condition: 'MP' }],
  ['heavy', { type: 'condition', condition: 'HP' }],
  ['hp', { type: 'condition', condition: 'HP' }],
  ['damaged', { type: 'condition', condition: 'DMG' }],
  ['damage', { type: 'condition', condition: 'DMG' }],
  ['version', { type: 'version' }],
  ['done', { type: 'done' }],
  ['finished', { type: 'done' }],
  ['all', { type: 'scope', all: true }],
  ['stop', { type: 'stop' }],
];
PHRASES.sort((a, b) => b[0].split(' ').length - a[0].split(' ').length);

const MOVE_WORDS = new Set(['yup', 'yep', 'yeah', 'next', 'necks', 'neck', 'text', 'nest', 'back', 'previous', 'previews', 'preview', 'pervious', 'done', 'finished', 'stop', 'remove', 'delete']);

/** Pause after a command before starting a fresh listening session (see useVoiceCommands). */
const RECYCLE_MS = 700;

export function normalizeSpeech(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[-–]/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Reads commands from words, starting at `from`. Returns the commands and how many words were used,
 * so words already acted on are not acted on again when the recognizer extends its guess.
 */
export function parseCommands(words: string[], from = 0, final = true): { commands: VoiceCommand[]; consumed: number } {
  const commands: VoiceCommand[] = [];
  let i = from;
  while (i < words.length) {
    let matched = false;
    for (const [phrase, cmd] of PHRASES) {
      const parts = phrase.split(' ');
      if (parts.every((p, k) => words[i + k] === p)) {
        if (cmd.type === 'version') {
          // 'version' takes the rest of what was said as the set code; wait for the full phrase.
          if (!final) return { commands, consumed: i };
          // The code runs until a word that moves on ("version m19 next").
          let end = i + parts.length;
          while (end < words.length && !MOVE_WORDS.has(words[end])) end++;
          const spoken = words.slice(i + parts.length, end).join(' ');
          commands.push(spoken ? { type: 'version', spoken } : cmd);
          i = end;
          matched = true;
          break;
        }
        commands.push(cmd);
        i += parts.length;
        matched = true;
        break;
      }
    }
    if (!matched) i++;
  }
  return { commands, consumed: i };
}

// Minimal typings for the Web Speech API (not in every TypeScript DOM lib).
interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: { length: number; [i: number]: RecognitionResult };
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const voiceSupported = (): boolean => typeof window !== 'undefined' && !!recognitionCtor();

/**
 * Given how many commands were already acted on for a phrase, returns the new ones. A partial guess
 * never takes back commands already acted on; the final guess resets the count to what it holds,
 * so a later "next" in a new phrase is never swallowed.
 */
export function takeFresh<T>(alreadyFired: number, commands: T[], isFinal: boolean): { fresh: T[]; fired: number } {
  const done = isFinal ? Math.min(alreadyFired, commands.length) : alreadyFired;
  return { fresh: commands.slice(done), fired: Math.max(done, commands.length) };
}

/**
 * Listens continuously and calls `onCommand` as soon as a command word is heard (it acts on partial
 * results, so you don't have to pause). Browsers stop listening after pauses and about once a
 * minute; this starts a fresh recognizer each time, with a watchdog in case a restart fails, and
 * reports `live: false` while it is reconnecting.
 */
export function useVoiceCommands(onCommand: (cmd: VoiceCommand) => void) {
  const [listening, setListening] = useState(false);
  const [live, setLive] = useState(false);
  const [heard, setHeard] = useState('');
  const [lastAction, setLastAction] = useState<{ text: string; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const handler = useRef(onCommand);
  handler.current = onCommand;
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const running = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const recycle = useRef<number | undefined>(undefined);

  const stop = () => {
    wanted.current = false;
    running.current = false;
    window.clearTimeout(timer.current);
    window.clearTimeout(recycle.current);
    recycle.current = undefined;
    setListening(false);
    setLive(false);
    const r = rec.current;
    rec.current = null;
    try {
      r?.abort();
    } catch {
      /* already stopped */
    }
  };

  const begin = () => {
    const Ctor = recognitionCtor();
    if (!Ctor || !wanted.current) return;
    window.clearTimeout(recycle.current);
    recycle.current = undefined;
    // Drop any previous recognizer first so only one holds the microphone.
    const old = rec.current;
    rec.current = null;
    try {
      old?.abort();
    } catch {
      /* already stopped */
    }
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = 'en-US';
    // Commands already acted on, per result. Counting commands (not word positions) survives the
    // recognizer revising its guess, e.g. merging "next next" into "next" mid-phrase.
    const fired = new Map<number, number>();
    r.onresult = (e) => {
      if (rec.current !== r) return;
      let acted = false;
      let waitingForVersion = false;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0].transcript.trim();
        if (text) setHeard(text);
        if (!res.isFinal && normalizeSpeech(text).includes('version')) waitingForVersion = true;
        const { commands } = parseCommands(normalizeSpeech(text), 0, res.isFinal);
        const { fresh, fired: count } = takeFresh(fired.get(i) ?? 0, commands, res.isFinal);
        fired.set(i, count);
        for (const c of fresh) {
          if (c.type === 'stop') {
            stop();
            return;
          }
          setLastAction({ text: c.type === 'finish' ? c.finish : c.type === 'condition' ? c.condition : c.type, at: Date.now() });
          handler.current(c);
          acted = true;
        }
      }
      // Recognizers often don't add a repeated word ("next next next") to their running text, so a
      // third "next" can go unseen. Once a command was acted on and you've paused, start a fresh
      // session so the next word arrives in clean text. Wait while a "version ..." is being said.
      if (waitingForVersion) {
        window.clearTimeout(recycle.current);
        recycle.current = undefined;
      } else if (acted || recycle.current !== undefined) {
        window.clearTimeout(recycle.current);
        recycle.current = window.setTimeout(() => {
          recycle.current = undefined;
          if (wanted.current && rec.current === r) begin();
        }, RECYCLE_MS);
      }
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setError('Microphone access was blocked. Allow the microphone for this site, then try again.');
        stop();
      }
    };
    (r as unknown as { onstart: (() => void) | null }).onstart = () => {
      if (rec.current !== r) return;
      running.current = true;
      setLive(true);
    };
    r.onend = () => {
      if (rec.current !== r) return;
      running.current = false;
      setLive(false);
      // Start a fresh recognizer shortly after; restarting inside onend can fail silently.
      if (wanted.current) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(begin, 200);
      }
    };
    rec.current = r;
    try {
      r.start();
    } catch {
      timer.current = window.setTimeout(begin, 500);
    }
  };

  const start = () => {
    if (!recognitionCtor()) {
      setError('Voice commands need Chrome, Edge or Safari.');
      return;
    }
    setError(null);
    wanted.current = true;
    setListening(true);
    begin();
  };

  // Watchdog: if listening was wanted but nothing is running for a few seconds, start again.
  useEffect(() => {
    if (!listening) return;
    const id = window.setInterval(() => {
      if (wanted.current && !running.current) begin();
    }, 3000);
    return () => window.clearInterval(id);
    // begin only reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening]);

  useEffect(
    () => () => {
      wanted.current = false;
      window.clearTimeout(timer.current);
      try {
        rec.current?.abort();
      } catch {
        /* ignore */
      }
    },
    [],
  );

  return { listening, live, heard, lastAction, error, start, stop, supported: voiceSupported() };
}

// ---------------------------------------------------------------- spoken set codes ("version M19")

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', won: '1', two: '2', to: '2', too: '2', three: '3', four: '4', for: '4', five: '5',
  six: '6', seven: '7', eight: '8', ate: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13',
  fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20',
};
const LETTER_WORDS: Record<string, string> = {
  ay: 'a', bee: 'b', be: 'b', see: 'c', sea: 'c', dee: 'd', ee: 'e', eff: 'f', gee: 'g', aitch: 'h', h: 'h',
  eye: 'i', jay: 'j', kay: 'k', el: 'l', ell: 'l', em: 'm', en: 'n', pee: 'p', pea: 'p', queue: 'q', cue: 'q',
  are: 'r', ar: 'r', es: 's', ess: 's', tee: 't', tea: 't', you: 'u', vee: 'v', ex: 'x', why: 'y', zee: 'z', zed: 'z',
};

/** "em aitch two" → "mh2", "M 19" → "m19", "x l n 65" → "xln65". */
export function spokenToCode(text: string): string {
  return normalizeSpeech(text)
    .filter((w) => w !== 'set' && w !== 'number' && w !== 'from')
    .map((w) => NUMBER_WORDS[w] ?? LETTER_WORDS[w] ?? w)
    .join('');
}

export interface PrintingLike {
  id: string;
  set: string;
  set_name: string;
  collector_number: string;
}

/**
 * Finds the printing the user named: a set code, optionally followed by a collector number
 * ("m19", "xln 65"), or a set name ("core set 2019"). Only this card's printings are considered.
 */
export function matchPrinting<T extends PrintingLike>(spoken: string, prints: T[]): T | undefined {
  const code = spokenToCode(spoken);
  if (!code || !prints.length) return undefined;
  const cn = (p: T) => p.collector_number.toLowerCase().replace(/[^a-z0-9]/g, '');
  // set code + collector number
  const exactNumber = prints.find((p) => code === `${p.set}${cn(p)}`);
  if (exactNumber) return exactNumber;
  // set code alone (first printing in that set), or the longest set code the words start with
  const bySet = prints.filter((p) => p.set === code);
  if (bySet.length) return bySet[0];
  const prefixed = prints
    .filter((p) => code.startsWith(p.set))
    .sort((a, b) => b.set.length - a.set.length);
  if (prefixed.length) {
    const rest = code.slice(prefixed[0].set.length);
    return prefixed.find((p) => p.set === prefixed[0].set && cn(p) === rest) ?? prefixed[0];
  }
  // set name
  const words = normalizeSpeech(spoken).join(' ');
  const byName = prints.filter((p) => normalizeSpeech(p.set_name).join(' ') === words);
  if (byName.length) return byName[0];
  const partName = prints.filter((p) => words.length >= 4 && normalizeSpeech(p.set_name).join(' ').includes(words));
  if (partName.length) return partName[0];
  // a near-miss set code (one letter off), only for codes of 3+ characters
  if (code.length >= 3) {
    const near = prints.filter((p) => p.set.length === code.length && [...p.set].filter((ch, i) => ch !== code[i]).length === 1);
    if (new Set(near.map((p) => p.set)).size === 1) return near[0];
  }
  return undefined;
}

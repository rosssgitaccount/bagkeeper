// Voice commands for checking a bag card by card ("next", "foil", "lightly played", ...).
import { useEffect, useRef, useState } from 'react';
import type { Condition, Finish } from '../../db/types';

export type VoiceCommand =
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'finish'; finish: Finish }
  | { type: 'condition'; condition: Condition }
  | { type: 'scope'; all: boolean }
  | { type: 'version' }
  | { type: 'done' }
  | { type: 'stop' };

// Longest phrases first so "non foil" wins over "foil" and "near mint" over "mint".
const PHRASES: [string, VoiceCommand][] = [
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
  ['okay', { type: 'next' }],
  ['ok', { type: 'next' }],
  ['skip', { type: 'next' }],
  ['back', { type: 'prev' }],
  ['previous', { type: 'prev' }],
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
export function parseCommands(words: string[], from = 0): { commands: VoiceCommand[]; consumed: number } {
  const commands: VoiceCommand[] = [];
  let i = from;
  while (i < words.length) {
    let matched = false;
    for (const [phrase, cmd] of PHRASES) {
      const parts = phrase.split(' ');
      if (parts.every((p, k) => words[i + k] === p)) {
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
 * Listens continuously and calls `onCommand` as soon as a command word is heard (it acts on partial
 * results, so you don't have to pause). Restarts itself when the browser stops listening.
 */
export function useVoiceCommands(onCommand: (cmd: VoiceCommand) => void) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [error, setError] = useState<string | null>(null);
  const handler = useRef(onCommand);
  handler.current = onCommand;
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);

  const stop = () => {
    wanted.current = false;
    setListening(false);
    rec.current?.abort();
    rec.current = null;
  };

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError('Voice commands need Chrome, Edge or Safari.');
      return;
    }
    setError(null);
    wanted.current = true;
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = 'en-US';
    const used = new Map<number, number>();
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const words = normalizeSpeech(res[0].transcript);
        const { commands, consumed } = parseCommands(words, used.get(i) ?? 0);
        // Only count words as used once a command was found in them; otherwise a later, better
        // guess for the same words can still be read.
        if (commands.length || res.isFinal) used.set(i, consumed);
        if (res[0].transcript.trim()) setHeard(res[0].transcript.trim());
        for (const c of commands) {
          if (c.type === 'stop') {
            stop();
            return;
          }
          handler.current(c);
        }
      }
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setError('Microphone access was blocked. Allow the microphone for this site, then try again.');
        stop();
      }
    };
    r.onend = () => {
      // Browsers stop after a pause or a minute; keep going until the user turns it off.
      if (wanted.current) {
        used.clear();
        try {
          r.start();
        } catch {
          /* already started */
        }
      }
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(
    () => () => {
      wanted.current = false;
      rec.current?.abort();
    },
    [],
  );

  return { listening, heard, error, start, stop, supported: voiceSupported() };
}

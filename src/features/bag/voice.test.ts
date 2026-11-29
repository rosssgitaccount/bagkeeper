import { describe, expect, it } from 'vitest';
import { normalizeSpeech, parseCommands } from './voice';

const types = (text: string, from = 0) => parseCommands(normalizeSpeech(text), from).commands.map((c) => ('finish' in c ? c.finish : 'condition' in c ? c.condition : c.type));

describe('voice commands', () => {
  it('understands the basic words', () => {
    expect(types('next')).toEqual(['next']);
    expect(types('Next.')).toEqual(['next']);
    expect(types('go back')).toEqual(['prev']);
    expect(types('foil next')).toEqual(['foil', 'next']);
    expect(types('stop')).toEqual(['stop']);
  });

  it('prefers longer phrases', () => {
    expect(types('non-foil')).toEqual(['nonfoil']);
    expect(types('non foil')).toEqual(['nonfoil']);
    expect(types('near mint')).toEqual(['NM']);
    expect(types('lightly played next')).toEqual(['LP', 'next']);
    expect(types('heavily played')).toEqual(['HP']);
  });

  it('ignores other words and common mishearings of next', () => {
    expect(types('um necks')).toEqual(['next']);
    expect(types('this is a lightning bolt')).toEqual([]);
  });

  it('skips words that were already acted on', () => {
    const words = normalizeSpeech('next foil next');
    const first = parseCommands(words.slice(0, 1));
    expect(first.consumed).toBe(1);
    expect(parseCommands(words, first.consumed).commands.map((c) => c.type)).toEqual(['finish', 'next']);
  });
});

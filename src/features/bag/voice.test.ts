import { describe, expect, it } from 'vitest';
import { matchPrinting, normalizeSpeech, parseCommands, spokenToCode, takeFresh } from './voice';

const types = (text: string, from = 0) => parseCommands(normalizeSpeech(text), from).commands.map((c) => ('finish' in c ? c.finish : 'condition' in c ? c.condition : c.type));

describe('voice commands', () => {
  it('understands the basic words', () => {
    expect(types('next')).toEqual(['next']);
    expect(types('Next.')).toEqual(['next']);
    expect(types('go back')).toEqual(['prev']);
    expect(types('foil next')).toEqual(['foil', 'next']);
    expect(types('stop')).toEqual(['stop']);
  });

  it('sets a card aside or leaves it, for the same card elsewhere in the bag', () => {
    expect(types('set aside')).toEqual(['aside']);
    expect(types('set it aside')).toEqual(['aside']);
    expect(types('put them aside next')).toEqual(['aside', 'next']);
    expect(types("it's behind")).toEqual(['aside']);
    expect(types('leave it here')).toEqual(['leave']);
    expect(types('leave it')).toEqual(['leave']);
    // "set" on its own is still a set code word, not a command.
    expect(types('set aside foil')).toEqual(['aside', 'foil']);
  });

  it('understands languages', () => {
    const langs = (text: string) => parseCommands(normalizeSpeech(text)).commands.map((c) => (c.type === 'language' ? c.language : c.type));
    expect(langs('Japanese')).toEqual(['ja']);
    expect(langs('japanese next')).toEqual(['ja', 'next']);
    expect(langs('english')).toEqual(['en']);
    expect(langs('traditional chinese')).toEqual(['zht']);
    expect(langs('chinese')).toEqual(['zhs']);
    expect(langs('german foil')).toEqual(['de', 'finish']);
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
    // Other words become an implicit version guess, which only acts if it exactly matches a printing.
    expect(types('this is a lightning bolt')).toEqual(['version']);
  });

  it('skips words that were already acted on', () => {
    const words = normalizeSpeech('next foil next');
    const first = parseCommands(words.slice(0, 1));
    expect(first.consumed).toBe(1);
    expect(parseCommands(words, first.consumed).commands.map((c) => c.type)).toEqual(['finish', 'next']);
  });
});


describe('spoken versions', () => {
  const prints = [
    { id: 'm10', set: 'm10', set_name: 'Magic 2010', collector_number: '146' },
    { id: 'm11', set: 'm11', set_name: 'Magic 2011', collector_number: '149' },
    { id: 'mh2a', set: 'mh2', set_name: 'Modern Horizons 2', collector_number: '127' },
    { id: 'mh2b', set: 'mh2', set_name: 'Modern Horizons 2', collector_number: '384' },
    { id: 'xln', set: 'xln', set_name: 'Ixalan', collector_number: '65' },
    { id: 'c21', set: 'c21', set_name: 'Commander 2021', collector_number: '263' },
  ];

  it('turns spoken letters and numbers into a code', () => {
    expect(spokenToCode('M 19')).toBe('m19');
    expect(spokenToCode('em aitch two')).toBe('mh2');
    expect(spokenToCode('x l n')).toBe('xln');
    expect(spokenToCode('C21')).toBe('c21');
  });

  it('finds the printing by set code, set + number, or set name', () => {
    expect(matchPrinting('M10', prints)?.id).toBe('m10');
    expect(matchPrinting('m eleven', prints)?.id).toBe('m11');
    expect(matchPrinting('MH2 384', prints)?.id).toBe('mh2b');
    expect(matchPrinting('em aitch two', prints)?.id).toBe('mh2a');
    expect(matchPrinting('x l n', prints)?.id).toBe('xln');
    expect(matchPrinting('Ixalan', prints)?.id).toBe('xln');
    expect(matchPrinting('commander 2021', prints)?.id).toBe('c21');
    expect(matchPrinting('zzz', prints)).toBeUndefined();
  });

  it('takes the rest of the phrase after "version", and waits for it to finish', () => {
    expect(parseCommands(normalizeSpeech('version MH2 384')).commands).toEqual([{ type: 'version', spoken: 'mh2 384' }]);
    expect(parseCommands(normalizeSpeech('foil version m10'), 0, false).commands).toEqual([{ type: 'finish', finish: 'foil' }]);
    expect(parseCommands(normalizeSpeech('version')).commands).toEqual([{ type: 'version' }]);
  });
});

describe('version followed by next', () => {
  it('switches version and then moves on', () => {
    expect(parseCommands(normalizeSpeech('version m19 next')).commands).toEqual([{ type: 'version', spoken: 'm19' }, { type: 'next' }]);
  });
});


describe('every checker button can be said', () => {
  it('maps each button label to its action', () => {
    const one = (t: string) => parseCommands(normalizeSpeech(t)).commands[0];
    expect(one('Previous')).toEqual({ type: 'prev' });
    expect(one('Next')).toEqual({ type: 'next' });
    expect(one('Done')).toEqual({ type: 'done' });
    expect(one('Normal')).toEqual({ type: 'finish', finish: 'nonfoil' });
    expect(one('Foil')).toEqual({ type: 'finish', finish: 'foil' });
    expect(one('Etched')).toEqual({ type: 'finish', finish: 'etched' });
    for (const [said, c] of [['NM', 'NM'], ['N M', 'NM'], ['LP', 'LP'], ['L P', 'LP'], ['MP', 'MP'], ['HP', 'HP'], ['H P', 'HP'], ['DMG', 'DMG'], ['D M G', 'DMG']] as const) {
      expect(one(said)).toEqual({ type: 'condition', condition: c });
    }
    expect(one('Change this card')).toEqual({ type: 'scope', all: false });
    expect(one('Change all 4')).toEqual({ type: 'scope', all: true });
    expect(one('Change version')).toEqual({ type: 'version' });
    expect(one('Remove this card')).toEqual({ type: 'remove' });
  });
});

describe('repeated next', () => {
  it('acts on each new next, even when the recognizer merges words', () => {
    let fired = 0;
    const step = (n: number, final: boolean) => {
      const r = takeFresh(fired, Array<string>(n).fill('next'), final);
      fired = r.fired;
      return r.fresh.length;
    };
    expect(step(1, false)).toBe(1); // "next"
    expect(step(2, false)).toBe(1); // "next next"
    expect(step(2, false)).toBe(0); // same guess again
    expect(step(1, true)).toBe(0); // final guess merged them into one "next"
    expect(step(2, false)).toBe(1); // another "next" is still acted on
  });
});

describe('previous', () => {
  it('accepts common mishearings', () => {
    for (const said of ['previous', 'Previews', 'preview', 'pervious', 'go back', 'back']) {
      expect(parseCommands(normalizeSpeech(said)).commands).toEqual([{ type: 'prev' }]);
    }
  });
});

describe('hidden next words', () => {
  it('treats yup / yep as next, alternating with next', () => {
    expect(parseCommands(normalizeSpeech('Yup')).commands).toEqual([{ type: 'next' }]);
    expect(parseCommands(normalizeSpeech('yep')).commands).toEqual([{ type: 'next' }]);
    expect(parseCommands(normalizeSpeech('next yup next yup')).commands.map((c) => c.type)).toEqual(['next', 'next', 'next', 'next']);
    expect(parseCommands(normalizeSpeech('version m19 yup')).commands).toEqual([{ type: 'version', spoken: 'm19' }, { type: 'next' }]);
  });

  it('treats any yes word as next', () => {
    for (const said of ['Yes', 'Yeah.', 'Okay', 'OK', 'alright', 'all right', 'sure', 'correct', 'uh-huh', 'mm-hmm', 'sounds good', 'got it', 'yes sir', 'perfect']) {
      expect(parseCommands(normalizeSpeech(said)).commands, said).toEqual([{ type: 'next' }]);
    }
    expect(parseCommands(normalizeSpeech('yes okay yeah next')).commands.map((c) => c.type)).toEqual(['next', 'next', 'next', 'next']);
    // "all right" is next, not "change all".
    expect(parseCommands(normalizeSpeech('all right')).commands).toEqual([{ type: 'next' }]);
    expect(parseCommands(normalizeSpeech('foil yes')).commands.map((c) => c.type)).toEqual(['finish', 'next']);
    // A yes word ends a spoken set code.
    expect(parseCommands(normalizeSpeech('version mh2 okay')).commands).toEqual([{ type: 'version', spoken: 'mh2' }, { type: 'next' }]);
    expect(parseCommands(normalizeSpeech('m19 yes')).commands).toEqual([{ type: 'version', spoken: 'm19', implicit: true }, { type: 'next' }]);
  });
});

describe('codes and numbers said without "version"', () => {
  const prints = [
    { id: 'm10', set: 'm10', set_name: 'Magic 2010', collector_number: '146' },
    { id: 'm19', set: 'm19', set_name: 'Core Set 2019', collector_number: '156' },
    { id: 'mh2a', set: 'mh2', set_name: 'Modern Horizons 2', collector_number: '127' },
    { id: 'mh2b', set: 'mh2', set_name: 'Modern Horizons 2', collector_number: '384' },
    { id: 'sld', set: 'sld', set_name: 'Secret Lair Drop', collector_number: '146' },
  ];

  it('turns leftover words into an implicit version once the phrase is complete', () => {
    expect(parseCommands(normalizeSpeech('M19')).commands).toEqual([{ type: 'version', spoken: 'm19', implicit: true }]);
    expect(parseCommands(normalizeSpeech('M19'), 0, false).commands).toEqual([]);
    expect(parseCommands(normalizeSpeech('m19 next')).commands).toEqual([{ type: 'version', spoken: 'm19', implicit: true }, { type: 'next' }]);
    expect(parseCommands(normalizeSpeech('146 of 280'), 0, true).commands).toEqual([{ type: 'version', spoken: '146 of 280', implicit: true }]);
    expect(parseCommands(normalizeSpeech('um next')).commands).toEqual([{ type: 'next' }]);
  });

  it('does not treat the count in "change all 4" as a collector number', () => {
    expect(parseCommands(normalizeSpeech('change all 4')).commands).toEqual([{ type: 'scope', all: true }]);
  });

  it('matches collector numbers, preferring the current set', () => {
    expect(matchPrinting('146', prints, { strict: true })?.id).toBe('m10');
    expect(matchPrinting('146', prints, { strict: true, preferSet: 'sld' })?.id).toBe('sld');
    expect(matchPrinting('384 of 400', prints, { strict: true })?.id).toBe('mh2b');
    expect(matchPrinting('384 out of 400', prints, { strict: true })?.id).toBe('mh2b');
    expect(matchPrinting('m19', prints, { strict: true })?.id).toBe('m19');
    expect(matchPrinting('mh2 384', prints, { strict: true })?.id).toBe('mh2b');
  });

  it('ignores near misses and set names when said without "version"', () => {
    expect(matchPrinting('999', prints, { strict: true })).toBeUndefined();
    expect(matchPrinting('magic 2010', prints, { strict: true })).toBeUndefined();
    expect(matchPrinting('lightning', prints, { strict: true })).toBeUndefined();
    expect(matchPrinting('magic 2010', prints)?.id).toBe('m10');
  });
});

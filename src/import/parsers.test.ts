import { describe, expect, it } from 'vitest';
import manaboxCsv from './__fixtures__/manabox.csv?raw';
import delverCsv from './__fixtures__/delver.csv?raw';
import delverMinimalCsv from './__fixtures__/delver-minimal.csv?raw';
import moxfieldCsv from './__fixtures__/moxfield.csv?raw';
import decklistTxt from './__fixtures__/decklist.txt?raw';
import unknownCsv from './__fixtures__/unknown.csv?raw';
import { parseDelver, parseManaBox, parseMoxfield, parseGeneric, guessMapping, headerSignature, readCsv } from './csv';
import { parseTextLine, parseTextList } from './text';
import { detectFormat, parseImport } from './detect';
import { mapCondition, mapFinish, mapLanguage } from './normalize';

describe('ManaBox CSV parser', () => {
  const result = parseManaBox(manaboxCsv);

  it('parses every row in file order', () => {
    expect(result.format).toBe('manabox');
    expect(result.rows.map((r) => r.name)).toEqual([
      'Lightning Bolt',
      'Borrowing 100,000 Arrows',
      'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki',
      'Sol Ring',
      'Ragavan, Nimble Pilferer',
      'Shock',
      'Thoughtseize',
      'Chain Lightning',
    ]);
    expect(result.issues).toEqual([]);
  });

  it('prefers the Scryfall ID and keeps set + collector number', () => {
    const bolt = result.rows[0];
    expect(bolt.scryfallId).toBe('7673784e-db4b-43a1-8d55-1bb9fc1e284f');
    expect(bolt.setCode).toBe('msc');
    expect(bolt.setName).toBe('Marvel Super Heroes Commander');
    expect(bolt.collectorNumber).toBe('806');
    expect(bolt.quantity).toBe(3);
    expect(bolt.purchasePrice).toBeCloseTo(0.64);
  });

  it('handles quotes and commas inside names', () => {
    expect(result.rows[1].name).toBe('Borrowing 100,000 Arrows');
    expect(result.rows[4].name).toBe('Ragavan, Nimble Pilferer');
  });

  it('maps foil values to finishes', () => {
    expect(result.rows.map((r) => r.finish)).toEqual(['nonfoil', 'nonfoil', 'foil', 'etched', 'nonfoil', 'nonfoil', 'nonfoil', 'nonfoil']);
  });

  it('maps ManaBox conditions', () => {
    expect(result.rows.map((r) => r.condition)).toEqual(['NM', 'LP', 'NM', 'LP', 'MP', 'HP', 'DMG', 'NM']);
  });

  it('keeps non-English languages and tolerates missing Scryfall IDs', () => {
    expect(result.rows[4].language).toBe('ja');
    expect(result.rows[7].language).toBe('de');
    expect(result.rows[6].scryfallId).toBeUndefined();
    expect(result.rows[6].setCode).toBe('2xm');
  });

  it('keeps line numbers from the source', () => {
    expect(result.rows[0].line).toBe(2);
    expect(result.rows[7].line).toBe(9);
  });
});

describe('Delver Lens CSV parser', () => {
  it('maps common Delver headers', () => {
    const { rows, issues } = parseDelver(delverCsv);
    expect(issues).toEqual([]);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({
      name: 'Counterspell',
      setCode: 'dsc',
      setName: 'Duskmourn: House of Horror Commander',
      collectorNumber: '114',
      quantity: 2,
      finish: 'nonfoil',
      condition: 'NM',
      language: 'en',
      scryfallId: '4f616706-ec97-4923-bb1e-11a69fbaa1f8',
    });
    expect(rows[1]).toMatchObject({ name: 'Borrowing 100,000 Arrows', finish: 'foil', condition: 'LP' });
    expect(rows[2]).toMatchObject({ name: 'Delver of Secrets // Insectile Aberration', language: 'ja' });
    expect(rows[3]).toMatchObject({ quantity: 4, condition: 'HP' });
  });

  it('defaults missing columns (qty 1, NM, en, nonfoil)', () => {
    const { rows } = parseDelver(delverCsv);
    expect(rows[4]).toMatchObject({ name: 'Opt', quantity: 1, condition: 'NM', language: 'en', finish: 'nonfoil' });
    expect(rows[4].scryfallId).toBeUndefined();
  });

  it('treats a full set name in a Set column as a set name', () => {
    const { rows } = parseDelver(delverMinimalCsv);
    expect(rows[0]).toMatchObject({ name: 'Lightning Strike', setName: 'Marvel Super Heroes', quantity: 2 });
    expect(rows[0].setCode).toBeUndefined();
    expect(rows[1]).toMatchObject({ name: 'Giant Growth', setCode: 'msh' });
  });
});

describe('Moxfield collection CSV parser', () => {
  const { rows, issues } = parseMoxfield(moxfieldCsv);
  it('parses all rows', () => {
    expect(issues).toEqual([]);
    expect(rows.map((r) => r.name)).toEqual(['Rhystic Study', 'Swords to Plowshares', 'Smothering Tithe', 'Fire // Ice', 'Borrowing 100,000 Arrows']);
  });
  it('maps Count, Edition, Collector Number, Foil, Condition, Language, Tags', () => {
    expect(rows[1]).toMatchObject({
      quantity: 2,
      setCode: 'trc',
      collectorNumber: '429',
      finish: 'foil',
      condition: 'LP',
      tags: ['trade', 'staples'],
    });
    expect(rows[2]).toMatchObject({ finish: 'etched', condition: 'MP', language: 'fr', purchasePrice: 55 });
    expect(rows[3]).toMatchObject({ condition: 'DMG' });
    expect(rows[4]).toMatchObject({ quantity: 3, language: 'ko' });
  });
});

describe('Text list parser', () => {
  it('parses every line shape', () => {
    expect(parseTextLine('4 Lightning Bolt')).toEqual({ quantity: 4, name: 'Lightning Bolt', finish: 'nonfoil', setCode: undefined, collectorNumber: undefined });
    expect(parseTextLine('4x Lightning Bolt')).toMatchObject({ quantity: 4, name: 'Lightning Bolt' });
    expect(parseTextLine('1 Sol Ring (C21) 263')).toMatchObject({ quantity: 1, name: 'Sol Ring', setCode: 'c21', collectorNumber: '263', finish: 'nonfoil' });
    expect(parseTextLine('1 Sol Ring (C21) 263 *F*')).toMatchObject({ name: 'Sol Ring', setCode: 'c21', collectorNumber: '263', finish: 'foil' });
    expect(parseTextLine('Lightning Bolt')).toMatchObject({ quantity: 1, name: 'Lightning Bolt' });
    expect(parseTextLine('1 Cyclonic Rift [RVR] 40')).toMatchObject({ setCode: 'rvr', collectorNumber: '40' });
    expect(parseTextLine('1 Sol Ring (C21)')).toMatchObject({ name: 'Sol Ring', setCode: 'c21', collectorNumber: undefined });
  });

  it('ignores blank lines, comments and section headers', () => {
    for (const line of ['', '   ', '// comment', '# note', 'Sideboard', 'Sideboard:', 'Commander', 'Deck', 'Maybeboard (2)', 'Creatures (12)']) {
      expect(parseTextLine(line)).toBeNull();
    }
  });

  it('parses the decklist fixture', () => {
    const { rows } = parseTextList(decklistTxt);
    expect(rows.map((r) => [r.quantity, r.name, r.finish])).toEqual([
      [1, 'Ragavan, Nimble Pilferer', 'nonfoil'],
      [4, 'Lightning Bolt', 'nonfoil'],
      [4, 'Shock', 'nonfoil'],
      [1, 'Sol Ring', 'nonfoil'],
      [1, 'Sol Ring', 'foil'],
      [1, 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'etched'],
      [1, 'Borrowing 100,000 Arrows', 'nonfoil'],
      [2, 'Chain Lightning', 'nonfoil'],
      [2, 'Abrade', 'nonfoil'],
      [1, 'Cyclonic Rift', 'nonfoil'],
    ]);
    expect(rows[5]).toMatchObject({ setCode: 'neo', collectorNumber: '141' });
  });

  it('skips the Arena "About / Name" header', () => {
    const { rows } = parseTextList('About\nName My Deck\n\nDeck\n2 Opt');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Opt', quantity: 2 });
  });
});

describe('Generic CSV with column mapping', () => {
  it('guesses known headers and parses with a manual mapping', () => {
    const table = readCsv(unknownCsv);
    expect(table.headers).toEqual(['Karte', 'Anzahl', 'Zustand', 'Bemerkung']);
    expect(Object.values(guessMapping(table.headers))).toEqual(['ignore', 'ignore', 'ignore', 'ignore']);
    const result = parseGeneric(unknownCsv, { Karte: 'name', Anzahl: 'quantity', Zustand: 'condition', Bemerkung: 'ignore' });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ name: 'Lightning Bolt', quantity: 3, condition: 'NM' });
    expect(result.rows[1]).toMatchObject({ name: 'Brainstorm', quantity: 1, condition: 'LP' });
    expect(headerSignature(table.headers)).toBe('karte|anzahl|zustand|bemerkung');
  });
});

describe('Format detection', () => {
  it('detects each format by its header row', () => {
    expect(detectFormat(manaboxCsv)).toBe('manabox');
    expect(detectFormat(moxfieldCsv)).toBe('moxfield');
    expect(detectFormat(delverCsv)).toBe('delver');
    expect(detectFormat(delverMinimalCsv)).toBe('delver');
    expect(detectFormat(decklistTxt)).toBe('text');
    expect(detectFormat(unknownCsv)).toBe('generic');
  });

  it('does not mistake a text line with a comma for CSV', () => {
    expect(detectFormat('4 Borrowing 100,000 Arrows\n2 Opt')).toBe('text');
    expect(detectFormat('Borrowing 100,000 Arrows')).toBe('text');
  });

  it('handles a UTF-8 BOM', () => {
    expect(detectFormat('\uFEFF' + manaboxCsv)).toBe('manabox');
    expect(parseImport('\uFEFF' + manaboxCsv).rows[0].name).toBe('Lightning Bolt');
  });

  it('parseImport dispatches by detected format', () => {
    expect(parseImport(moxfieldCsv).format).toBe('moxfield');
    expect(parseImport(decklistTxt).format).toBe('text');
  });
});

describe('Value mapping', () => {
  it('maps conditions', () => {
    expect(mapCondition('near_mint')).toBe('NM');
    expect(mapCondition('lightly_played')).toBe('LP');
    expect(mapCondition('moderately_played')).toBe('MP');
    expect(mapCondition('heavily_played')).toBe('HP');
    expect(mapCondition('damaged')).toBe('DMG');
    expect(mapCondition('Near Mint')).toBe('NM');
    expect(mapCondition('')).toBe('NM');
  });
  it('maps finishes', () => {
    expect(mapFinish('normal')).toBe('nonfoil');
    expect(mapFinish('foil')).toBe('foil');
    expect(mapFinish('etched')).toBe('etched');
    expect(mapFinish('true')).toBe('foil');
    expect(mapFinish('')).toBe('nonfoil');
  });
  it('maps languages', () => {
    expect(mapLanguage('English')).toBe('en');
    expect(mapLanguage('Japanese')).toBe('ja');
    expect(mapLanguage('zhs')).toBe('zhs');
    expect(mapLanguage('Chinese Simplified')).toBe('zhs');
    expect(mapLanguage('')).toBe('en');
  });
});

import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { decodeSeries, trendChanges, trendDate, trendSeries, type TrendFile } from './trends';

function item(id: string, finish: Entry['finish'], quantity: number, prices: CachedCard['prices']): SearchItem {
  const card = { id, name: `Card ${id}`, set: 'tst', set_name: 'T', collector_number: '1', rarity: 'rare', colors: [], color_identity: [], cmc: 0, type_line: 'Instant', prices, layout: 'normal', fetchedAt: 0 } as CachedCard;
  const entry = { id: `e${id}${finish}${quantity}`, scryfallId: id, locationType: 'bag', locationId: 'b1', quantity, finish, condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0 } as Entry;
  return { entry, card, name: card.name, nameNorm: card.name.toLowerCase(), groupKey: id, locationLabel: 'B1', locSort: 0 };
}

const file: TrendFile = {
  v: 1,
  source: 'TCGplayer (via MTGJSON)',
  end: '2026-11-30',
  days: 8,
  minUsd: 1,
  cards: {
    // 7.42 for 2 days, +0.21, then −0.04, then flat (trailing days left off).
    a: { n: '742,,21,,-4' },
    // Unknown for 3 days, then 1.00 rising to 4.00.
    b: { n: ',,,100,100,,100,100', f: '500,,,,,,,-100' },
  },
};

describe('price trends', () => {
  it('decodes cents with day-to-day changes, filling the days left off', () => {
    expect(decodeSeries('742,,21,,-4', 8)).toEqual([7.42, 7.42, 7.63, 7.63, 7.59, 7.59, 7.59, 7.59]);
    expect(decodeSeries(',,,100,100,,100,100', 8)).toEqual([null, null, null, 1, 2, 2, 3, 4]);
    expect(decodeSeries('', 3)).toEqual([null, null, null]);
  });

  it('dates each day back from the last one', () => {
    expect(trendDate(file, 7).toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(trendDate(file, 0).toISOString().slice(0, 10)).toBe('2026-11-23');
  });

  it('finds the series for a printing and finish', () => {
    expect(trendSeries(file, 'b', 'foil')?.at(-1)).toBe(4);
    expect(trendSeries(file, 'b', 'etched')).toBeNull();
    expect(trendSeries(file, 'zzz', 'nonfoil')).toBeNull();
  });

  it('lists owned cards that moved over the chosen days, one row per printing and finish', () => {
    const owned = [item('a', 'nonfoil', 2, { usd: '7.59' }), item('a', 'nonfoil', 1, { usd: '7.59' }), item('b', 'nonfoil', 1, { usd: '4' }), item('b', 'foil', 1, { usd_foil: '4' }), item('c', 'nonfoil', 1, { usd: '9' })];
    const usd = { currency: 'USD' as const, cadMultiplier: 1.4 };
    const three = trendChanges(owned, file, usd, 3);
    const byKey = new Map(three.map((c) => [c.key, c]));
    expect(byKey.get('b|nonfoil')).toMatchObject({ then: 2, now: 4, change: 2, pct: 1 });
    expect(byKey.get('b|foil')).toMatchObject({ then: 5, now: 4, change: -1 });
    expect(byKey.has('a|nonfoil')).toBe(false); // flat for the last 3 days
    expect(byKey.has('c|nonfoil')).toBe(false); // not in the file
    expect(byKey.get('b|nonfoil')!.series).toEqual([2, 2, 3, 4]);

    const week = trendChanges(owned, file, usd, 7);
    const a = week.find((c) => c.key === 'a|nonfoil')!;
    expect(a).toMatchObject({ then: 7.42, now: 7.59, change: 0.17, quantity: 3 });
    expect(a.items).toHaveLength(2);
    // Before its first known price, a card has nothing to compare with.
    expect(week.some((c) => c.key === 'b|nonfoil')).toBe(false);

    const cad = trendChanges(owned, file, { currency: 'CAD', cadMultiplier: 1.5 }, 3).find((c) => c.key === 'b|nonfoil')!;
    expect([cad.then, cad.now]).toEqual([3, 6]);
  });
});

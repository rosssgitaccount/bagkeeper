import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { binderAdvice, describeHold, hasHeld, priceHold } from './hold';
import { collectionValueSeries, type TrendFile } from './trends';

const NOW = Date.parse('2026-11-30T18:00:00Z');

function item(id: string, usd: string, locationType: Entry['locationType'], quantity = 1, history?: CachedCard['priceHistory']): SearchItem {
  const card = { id, name: `Card ${id}`, set: 'tst', set_name: 'T', collector_number: '1', rarity: 'rare', colors: [], color_identity: [], cmc: 0, type_line: 'Instant', prices: { usd }, layout: 'normal', fetchedAt: 0, priceHistory: history } as CachedCard;
  const entry = { id: `e${id}`, scryfallId: id, locationType, locationId: locationType === 'binder' ? 'binder' : 'b1', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0 } as Entry;
  return { entry, card, name: card.name, nameNorm: card.name.toLowerCase(), groupKey: id, locationLabel: 'B1-R1-01', locSort: 0 };
}

// 10 days ending Nov 30. Prices in cents, first value then daily changes.
const trends: TrendFile = {
  v: 1,
  source: 'TCGplayer (via MTGJSON)',
  end: '2026-11-30',
  days: 10,
  minUsd: 1,
  cards: {
    // Over $5 the whole time.
    steady: { n: '800' },
    // $3 until Nov 28, then $9 on Nov 29 and 30: a 2-day spike.
    spike: { n: '300,,,,,,,,600' },
    // $8 until Nov 23, then $4 for the last 8 days.
    drop: { n: '800,,-400' },
  },
};

describe('how long a price has held', () => {
  it('counts the days on the same side of the binder amount', () => {
    const steady = priceHold(item('steady', '8', 'bag').card, 'nonfoil', 5, trends, NOW)!;
    expect(steady).toMatchObject({ above: true, days: 10, atLeast: true });
    expect(describeHold(steady, 5)).toBe('over $5.00 for 10+ days');

    const spike = priceHold(item('spike', '9', 'bag').card, 'nonfoil', 5, trends, NOW)!;
    expect(spike).toMatchObject({ above: true, days: 2, atLeast: false });
    expect(hasHeld(spike, 7)).toBe(false);
    expect(hasHeld(spike, 0)).toBe(true);

    const drop = priceHold(item('drop', '4', 'binder').card, 'nonfoil', 5, trends, NOW)!;
    expect(drop).toMatchObject({ above: false, days: 8 });
    expect(describeHold(drop, 5)).toBe('$5.00 or less for 8 days');
  });

  it('treats a card that only crossed since the last daily price as new', () => {
    // The trends still say $3 but today it's $7.
    const h = priceHold(item('spike2', '7', 'bag').card, 'nonfoil', 5, { ...trends, cards: { spike2: { n: '300' } } }, NOW)!;
    expect(h).toMatchObject({ above: true, days: 0 });
    expect(describeHold(h, 5)).toBe('over $5.00 since today');
  });

  it('counts a card missing from the trends (under $1 all month) as below the amount all along', () => {
    expect(priceHold(item('cheap', '0.5', 'binder').card, 'nonfoil', 5, trends, NOW)).toMatchObject({ above: false, atLeast: true, days: 10 });
  });

  it('falls back to prices saved on this device', () => {
    const history = [
      { at: NOW - 20 * 86400000, prices: { usd: '2' } },
      { at: NOW - 12 * 86400000, prices: { usd: '6' } },
      { at: NOW - 1 * 86400000, prices: { usd: '7' } },
    ];
    expect(priceHold(item('x', '7', 'bag', 1, history).card, 'nonfoil', 5, null, NOW)).toMatchObject({ above: true, days: 12, atLeast: false });
    expect(priceHold(item('y', '7', 'bag').card, 'nonfoil', 5, null, NOW)).toMatchObject({ days: null });
  });

  it('splits binder suggestions into ready and waiting', () => {
    const items = [item('steady', '8', 'bag'), item('spike', '9', 'bag'), item('drop', '4', 'binder'), item('unknown', '12', 'inbox')];
    const a = binderAdvice(items, 5, 7, trends, NOW);
    expect(a.toBinder.map((i) => i.entry.scryfallId).sort()).toEqual(['steady', 'unknown']);
    expect(a.toBinderWaiting.map((i) => i.entry.scryfallId)).toEqual(['spike']);
    expect(a.outOfBinder.map((i) => i.entry.scryfallId)).toEqual(['drop']);
    // With a 10-day hold the drop has to wait too.
    expect(binderAdvice(items, 5, 10, trends, NOW).outOfBinderWaiting.map((i) => i.entry.scryfallId)).toEqual(['drop']);
  });
});

describe('collection value over time', () => {
  it('adds up what the cards owned now were worth each day, then today', () => {
    const items = [item('steady', '8', 'bag', 2), item('drop', '4', 'binder'), item('cheap', '0.5', 'bag', 4)];
    const pts = collectionValueSeries(items, trends, { currency: 'USD', cadMultiplier: 1.4 }, NOW + 86400000);
    expect(pts).toHaveLength(11);
    // Day 1: 2 × 8 + 8 + 4 × 0.5 (not in the file: today's price) = 26; last day: 16 + 4 + 2 = 22.
    expect(pts[0].value).toBe(26);
    expect(pts[9].value).toBe(22);
    expect(pts[10].value).toBe(22);
    const cad = collectionValueSeries(items, trends, { currency: 'CAD', cadMultiplier: 1.5 }, NOW);
    expect(cad).toHaveLength(10);
    expect(cad[0].value).toBe(39);
  });
});

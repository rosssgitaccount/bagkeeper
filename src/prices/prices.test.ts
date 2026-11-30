import { describe, expect, it } from 'vitest';
import type { CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { mergePriceHistory } from '../scryfall/cache';
import { baselinePoint, binderAlerts, priceChanges } from './changes';
import { describeUpdate } from './update';

const H = 60 * 60 * 1000;
const D = 24 * H;

function card(id: string, usd: string | null, fetchedAt: number, history?: CachedCard['priceHistory']): CachedCard {
  return {
    id,
    name: `Card ${id}`,
    set: 'tst',
    set_name: 'Test',
    collector_number: '1',
    rarity: 'rare',
    colors: [],
    color_identity: [],
    cmc: 0,
    type_line: 'Instant',
    prices: { usd, usd_foil: null },
    layout: 'normal',
    fetchedAt,
    priceHistory: history,
  };
}

function entry(id: string, scryfallId: string, quantity: number, locationType: Entry['locationType'] = 'bag'): Entry {
  return { id, scryfallId, locationType, locationId: locationType === 'binder' ? 'binder' : 'bag1', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: [], addedAt: 0, updatedAt: 0 };
}

function item(e: Entry, c: CachedCard): SearchItem {
  return { entry: e, card: c, name: c.name, nameNorm: c.name.toLowerCase(), groupKey: c.id, locationLabel: 'B1-R1-01', locSort: 1 };
}

const usd = { currency: 'USD' as const, cadMultiplier: 1 };

describe('price history', () => {
  it('keeps the old prices when new ones arrive a day later', () => {
    const old = card('a', '1.00', 0);
    const fresh = card('a', '2.00', D);
    expect(mergePriceHistory(old, fresh).priceHistory).toEqual([{ at: 0, prices: old.prices }]);
  });

  it('replaces instead of adding a point when fetched again within 12 hours', () => {
    const old = card('a', '1.00', D, [{ at: 0, prices: { usd: '0.50' } }]);
    const merged = mergePriceHistory(old, card('a', '2.00', D + H));
    expect(merged.priceHistory).toHaveLength(1);
    expect(merged.prices.usd).toBe('2.00');
  });

  it('picks the newest point before the cutoff, or the oldest one', () => {
    const c = card('a', '3.00', 10 * D, [
      { at: 0, prices: { usd: '1.00' } },
      { at: 5 * D, prices: { usd: '2.00' } },
    ]);
    expect(baselinePoint(c, 6 * D)?.prices.usd).toBe('2.00');
    expect(baselinePoint(c, -Infinity)?.prices.usd).toBe('1.00');
    expect(baselinePoint(c, Infinity)?.prices.usd).toBe('2.00');
    expect(baselinePoint(card('b', '1', 0), Infinity)).toBeNull();
  });
});

describe('price changes', () => {
  const riser = card('a', '6.00', 10 * D, [{ at: 0, prices: { usd: '2.00' } }]);
  const faller = card('b', '1.50', 10 * D, [{ at: 0, prices: { usd: '8.00' } }]);
  const flat = card('c', '1.00', 10 * D, [{ at: 0, prices: { usd: '1.00' } }]);

  it('groups copies of a printing and reports the change per copy', () => {
    const rows = priceChanges([item(entry('1', 'a', 2), riser), item(entry('2', 'a', 1), riser), item(entry('3', 'b', 1, 'binder'), faller), item(entry('4', 'c', 1), flat)], usd, -Infinity);
    const a = rows.find((r) => r.card.id === 'a')!;
    expect([a.quantity, a.then, a.now, a.change, a.pct]).toEqual([3, 2, 6, 4, 2]);
    expect(rows.find((r) => r.card.id === 'b')?.change).toBe(-6.5);
    expect(rows.some((r) => r.card.id === 'c')).toBe(false);
  });

  it('flags cards to put in or take out of the binder', () => {
    const cards = new Map([
      ['a', riser],
      ['b', faller],
    ]);
    const alerts = binderAlerts([entry('1', 'a', 2), entry('2', 'b', 1, 'binder'), entry('3', 'a', 1, 'binder')], cards, 5);
    expect([...alerts.toBinder]).toEqual(['1']);
    expect([...alerts.outOfBinder]).toEqual(['2']);
    expect(binderAlerts([entry('1', 'a', 2)], cards, 0).toBinder.size).toBe(0);
  });

  it('describes an update in plain words', () => {
    const notes = describeUpdate({ updated: 10, newToBinder: 2, newOutOfBinder: 1, bigRisers: 0 }, 5);
    expect(notes.map((n) => n.message)).toEqual([
      '2 cards are now worth over $5.00. Put them in the Binder.',
      '1 Binder card has dropped to $5.00 or less. You can take it out.',
    ]);
  });
});

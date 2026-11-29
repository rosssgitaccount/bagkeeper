import { describe, expect, it } from 'vitest';
import { countedCards, fillSegments, fillStatus, newlyLowBags, summarizeHealth, DEFAULT_THRESHOLDS, type Thresholds } from './health';
import { planConsolidation, recommendPlacement, renumberRow, suggestBagForSingle } from './planner';
import { describeChunk, freeSpace, type SlotBag, type SlotBox } from './model';

const T: Thresholds = DEFAULT_THRESHOLDS;
const BOXES: SlotBox[] = [
  { id: 'box1', number: 1, rows: 4 },
  { id: 'box2', number: 2, rows: 4 },
];

function bag(id: string, boxNumber: number, row: number, position: number, physical: number, extra: Partial<SlotBag> = {}): SlotBag {
  return { id, boxId: `box${boxNumber}`, boxNumber, row, position, capacity: 75, physical, reserved: 0, status: 'open', ...extra };
}
const names = (n: number) => Array.from({ length: n }, (_, i) => `Card ${i + 1}`);

describe('fill status thresholds', () => {
  it('handles the edges of each band', () => {
    const b = (physical: number) => ({ physical, reserved: 0, capacity: 100 });
    expect(fillStatus(b(0), T)).toBe('empty');
    expect(fillStatus(b(1), T)).toBe('low');
    expect(fillStatus(b(29), T)).toBe('low');
    expect(fillStatus(b(30), T)).toBe('ok'); // exactly 30% is not low
    expect(fillStatus(b(89), T)).toBe('ok');
    expect(fillStatus(b(90), T)).toBe('nearlyFull'); // 90% or more
    expect(fillStatus(b(99), T)).toBe('nearlyFull');
    expect(fillStatus(b(100), T)).toBe('full');
    expect(fillStatus(b(120), T)).toBe('full');
  });

  it('works with a 75-card bag (22 low, 23 ok)', () => {
    expect(fillStatus({ physical: 22, reserved: 0, capacity: 75 }, T)).toBe('low');
    expect(fillStatus({ physical: 23, reserved: 0, capacity: 75 }, T)).toBe('ok');
    expect(fillStatus({ physical: 68, reserved: 0, capacity: 75 }, T)).toBe('nearlyFull');
  });

  it('respects custom thresholds', () => {
    const t = { lowPct: 50, nearlyFullPct: 80, countPulledAsInBag: true };
    expect(fillStatus({ physical: 49, reserved: 0, capacity: 100 }, t)).toBe('low');
    expect(fillStatus({ physical: 80, reserved: 0, capacity: 100 }, t)).toBe('nearlyFull');
  });
});

describe('reserved space accounting', () => {
  it('counts pulled cards as still in the bag by default', () => {
    const b = { physical: 10, reserved: 40, capacity: 75 };
    expect(countedCards(b, T)).toBe(50);
    expect(fillStatus(b, T)).toBe('ok');
  });

  it('can ignore pulled cards for fill level when the setting is off', () => {
    const b = { physical: 10, reserved: 40, capacity: 75 };
    expect(fillStatus(b, { ...T, countPulledAsInBag: false })).toBe('low');
  });

  it('a bag with only reserved cards is not empty', () => {
    expect(fillStatus({ physical: 0, reserved: 5, capacity: 75 }, T)).toBe('low');
  });

  it('free space always excludes reserved space', () => {
    expect(freeSpace(bag('a', 1, 1, 1, 50, { reserved: 20 }))).toBe(5);
  });

  it('fill bar segments split physical and reserved', () => {
    expect(fillSegments({ physical: 30, reserved: 15, capacity: 75 })).toEqual({ physical: 0.4, reserved: 0.2 });
  });

  it('flags only bags that newly became low', () => {
    const before = new Map([
      ['a', bag('a', 1, 1, 1, 30)],
      ['b', bag('b', 1, 1, 2, 10)],
    ]);
    const after = [bag('a', 1, 1, 1, 14), bag('b', 1, 1, 2, 9)];
    expect(newlyLowBags(before, after, T).map((b) => b.id)).toEqual(['a']);
  });

  it('summarizes health', () => {
    const s = summarizeHealth([bag('a', 1, 1, 1, 0), bag('b', 1, 1, 2, 10), bag('c', 1, 1, 3, 75), bag('d', 1, 1, 4, 50)], T);
    expect(s).toMatchObject({ empty: 1, low: 1, full: 1, ok: 1, lowBagIds: ['b'], emptyBagIds: ['a'] });
  });
});

describe('recommendPlacement (Recommended bags)', () => {
  const opts = { defaultCapacity: 75, maxBagsPerRow: 0 };

  it('picks the best fit: smallest gap that still holds the batch', () => {
    const bags = [bag('a', 1, 1, 1, 40), bag('b', 1, 1, 2, 60), bag('c', 1, 1, 3, 70)];
    const plan = recommendPlacement(names(12), bags, BOXES, opts);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]).toMatchObject({ bagId: 'b', kind: 'topoff', from: 1, to: 12, before: 60, after: 72 });
    expect(plan.newBags).toEqual([]);
  });

  it('breaks best-fit ties by same box+row as the last bag, then lowest position', () => {
    const bags = [bag('a', 1, 1, 1, 60), bag('b', 2, 3, 5, 60), bag('c', 2, 3, 1, 70)];
    const plan = recommendPlacement(names(10), bags, BOXES, { ...opts, lastBagId: 'c' });
    expect(plan.chunks[0].bagId).toBe('b');
    const plan2 = recommendPlacement(names(10), bags, BOXES, opts);
    expect(plan2.chunks[0].bagId).toBe('a');
  });

  it('tops off partial bags first, then opens a new bag, with chunked instructions', () => {
    const bags = [bag('b14', 1, 1, 4, 52), bag('b26', 1, 2, 6, 75)];
    const plan = recommendPlacement(names(98), bags, BOXES, { ...opts, lastBagId: 'b26' });
    expect(plan.chunks.map((c) => [c.kind, c.from, c.to, c.before, c.after])).toEqual([
      ['topoff', 1, 23, 52, 75],
      ['new', 24, 98, 0, 75],
    ]);
    expect(plan.newBags).toHaveLength(1);
    expect(plan.newBags[0]).toMatchObject({ boxId: 'box1', row: 2, position: 7 });
    expect(describeChunk(plan.chunks[0], 'B1-R1-04')).toBe('Cards 1–23 → top off B1-R1-04 (52→75) (first: Card 1 · last: Card 23)');
    expect(describeChunk(plan.chunks[1], 'B1-R2-07')).toContain('Cards 24–98 → B1-R2-07 (new bag');
  });

  it('reuses empty bags before creating new positions', () => {
    const bags = [bag('full', 1, 1, 1, 75), bag('empty', 1, 1, 2, 0, { reusable: true })];
    const plan = recommendPlacement(names(30), bags, BOXES, opts);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]).toMatchObject({ bagId: 'empty', kind: 'reuse', count: 30 });
    expect(plan.newBags).toEqual([]);
  });

  it('never uses full, reserved or space reserved for pulled cards', () => {
    const bags = [bag('fullStatus', 1, 1, 1, 10, { status: 'full' }), bag('reservedStatus', 1, 1, 2, 10, { status: 'reserved' }), bag('pulled', 1, 1, 3, 40, { reserved: 30 })];
    const plan = recommendPlacement(names(10), bags, BOXES, opts);
    expect(plan.chunks[0]).toMatchObject({ bagId: 'pulled', count: 5, before: 70, after: 75 });
    expect(plan.chunks[1].kind).toBe('new');
    expect(plan.chunks[1].count).toBe(5);
  });

  it('suggests a single-card bag: last used if room, else best partial', () => {
    const bags = [bag('a', 1, 1, 1, 70), bag('b', 1, 1, 2, 75), bag('c', 1, 1, 3, 20)];
    expect(suggestBagForSingle(bags, 'c')?.id).toBe('c');
    expect(suggestBagForSingle(bags, 'b')?.id).toBe('a');
  });
});

describe('planConsolidation', () => {
  it('moves each low bag whole into a destination with room (one move per bag)', () => {
    const bags = [bag('low', 1, 2, 7, 14), bag('dest', 1, 2, 5, 61), bag('other', 1, 1, 1, 40)];
    const plan = planConsolidation(bags, T);
    expect(plan.steps).toEqual([
      { sourceBagId: 'low', destBagId: 'dest', cardCount: 14, reservedCount: 0, sourceBefore: 14, destBefore: 61, destAfter: 75, destCapacity: 75 },
    ]);
  });

  it('never overfills a destination', () => {
    const bags = [bag('l1', 1, 1, 1, 20), bag('l2', 1, 1, 2, 20), bag('d', 1, 1, 3, 40), bag('e', 1, 1, 4, 50)];
    const plan = planConsolidation(bags, T);
    const totals = new Map(bags.map((b) => [b.id, b.physical]));
    for (const s of plan.steps) {
      totals.set(s.destBagId, totals.get(s.destBagId)! + s.cardCount);
      totals.set(s.sourceBagId, 0);
      expect(s.destAfter).toBeLessThanOrEqual(s.destCapacity);
    }
    for (const v of totals.values()) expect(v).toBeLessThanOrEqual(75);
    expect(plan.steps).toHaveLength(2);
  });

  it('prefers a single destination that holds everything over splitting (minimum moves)', () => {
    const bags = [bag('low', 1, 1, 1, 10), bag('d5a', 1, 1, 2, 70), bag('d5b', 1, 1, 3, 70), bag('d12', 1, 1, 4, 63)];
    const plan = planConsolidation(bags, T);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].destBagId).toBe('d12');
  });

  it('prefers the same row, then the same box', () => {
    const bags = [bag('low', 1, 2, 3, 10), bag('otherBox', 2, 2, 1, 60), bag('sameBox', 1, 3, 1, 60), bag('sameRow', 1, 2, 9, 30)];
    expect(planConsolidation(bags, T).steps[0].destBagId).toBe('sameRow');
    const noRow = bags.filter((b) => b.id !== 'sameRow');
    expect(planConsolidation(noRow, T).steps[0].destBagId).toBe('sameBox');
  });

  it('merges low bags into each other when no healthy bag has room, moving each card once', () => {
    const bags = [bag('a', 1, 1, 1, 5), bag('b', 1, 1, 2, 10), bag('c', 1, 1, 3, 20), bag('full', 1, 1, 4, 75)];
    const plan = planConsolidation(bags, T);
    const sources = plan.steps.map((s) => s.sourceBagId);
    const dests = plan.steps.map((s) => s.destBagId);
    // nobody both receives and later moves out
    for (const d of dests) expect(sources.indexOf(d) === -1 || sources.indexOf(d) < dests.indexOf(d)).toBe(true);
    expect(plan.steps.length).toBe(2);
    expect(new Set(sources).size).toBe(2);
  });

  it('respects reserved space: never moves cards into space reserved for pulled cards', () => {
    const bags = [bag('low', 1, 1, 1, 10), bag('dest', 1, 1, 2, 40, { reserved: 30 })];
    const plan = planConsolidation(bags, T);
    expect(plan.steps).toEqual([]);
    expect(plan.stuck).toEqual(['low']);
  });

  it('moves the reservations of pulled cards along with the source bag', () => {
    const bags = [bag('low', 1, 1, 1, 5, { reserved: 5 }), bag('dest', 1, 1, 2, 60)];
    const plan = planConsolidation(bags, T);
    expect(plan.steps[0]).toMatchObject({ cardCount: 5, reservedCount: 5, destAfter: 70 });
  });

  it('renumbers a row without gaps', () => {
    expect(renumberRow([{ id: 'x', position: 1 }, { id: 'y', position: 3 }, { id: 'z', position: 7 }])).toEqual([
      { id: 'y', from: 3, to: 2 },
      { id: 'z', from: 7, to: 3 },
    ]);
  });
});

describe('split instructions with identical cards', () => {
  it('says which copy the cut falls on', async () => {
    const { autoFill } = await import('../import/allocator');
    const { describeChunk } = await import('./model');
    const names = ['A', 'B', 'Tempest Hawk', 'Tempest Hawk', 'Tempest Hawk', 'Tempest Hawk', 'C'];
    const box = { id: 'x', number: 1, rows: 1, type: 'monster3200' as const };
    const plan = autoFill(names, { boxId: 'x', row: 1, position: 1 }, [], [box], { defaultCapacity: 4, maxBagsPerRow: 0 });
    const [c1, c2] = plan.chunks;
    expect(describeChunk(c1, 'B1-R1-01')).toContain('last: Tempest Hawk (copy 2 of 4 in a row; the other 2 go in the next bag)');
    expect(describeChunk(c2, 'B1-R1-02')).toContain('first: Tempest Hawk (copy 3 of 4 in a row)');
    expect(describeChunk(c2, 'B1-R1-02')).toContain('last: C)');
  });
});

import { describe, expect, it } from 'vitest';
import { autoFill, newBagPlan, nextFreePosition, splitRowsByChunks } from './allocator';
import { describeChunk, type SlotBag, type SlotBox } from '../storage/model';
import { recommendPlacement } from '../storage/planner';

const BOXES: SlotBox[] = [
  { id: 'box1', number: 1, rows: 4 },
  { id: 'box2', number: 2, rows: 4 },
];
const opts = { defaultCapacity: 75, maxBagsPerRow: 0 };
const names = (n: number) => Array.from({ length: n }, (_, i) => `Card ${i + 1}`);
function bag(id: string, row: number, position: number, physical: number, extra: Partial<SlotBag> = {}): SlotBag {
  return { id, boxId: 'box1', boxNumber: 1, row, position, capacity: 75, physical, reserved: 0, status: 'open', ...extra };
}

describe('autoFill allocator', () => {
  it('splits by capacity and creates bags from B1-R1-01 in an empty box', () => {
    const plan = autoFill(names(200), { boxId: 'box1', row: 1, position: 1 }, [], BOXES, opts);
    expect(plan.chunks.map((c) => [c.position, c.from, c.to, c.kind])).toEqual([
      [1, 1, 75, 'new'],
      [2, 76, 150, 'new'],
      [3, 151, 200, 'new'],
    ]);
    expect(plan.newBags.map((b) => b.position)).toEqual([1, 2, 3]);
    expect(plan.chunks[0].fills).toBe(true);
    expect(plan.chunks[2].fills).toBe(false);
  });

  it('starts mid-row and tops off an existing partial start bag', () => {
    const bags = [bag('b1', 2, 7, 60)];
    const plan = autoFill(names(40), { boxId: 'box1', row: 2, position: 7 }, bags, BOXES, opts);
    expect(plan.chunks.map((c) => [c.bagId === 'b1' ? 'b1' : 'new', c.position, c.from, c.to, c.before, c.after])).toEqual([
      ['b1', 7, 1, 15, 60, 75],
      ['new', 8, 16, 40, 0, 25],
    ]);
  });

  it('skips full and reserved bags in the run and uses free space of open ones', () => {
    const bags = [bag('p1', 1, 1, 75), bag('p2', 1, 2, 10, { status: 'reserved' }), bag('p3', 1, 3, 70)];
    const plan = autoFill(names(10), { boxId: 'box1', row: 1, position: 1 }, bags, BOXES, opts);
    expect(plan.chunks.map((c) => [c.position, c.count])).toEqual([
      [3, 5],
      [4, 5],
    ]);
  });

  it('keeps scan order and reports first/last card names per chunk', () => {
    const list = names(80);
    const plan = autoFill(list, { boxId: 'box1', row: 2, position: 7 }, [], BOXES, opts);
    expect(plan.chunks[0]).toMatchObject({ firstName: 'Card 1', lastName: 'Card 75' });
    expect(plan.chunks[1]).toMatchObject({ firstName: 'Card 76', lastName: 'Card 80' });
    expect(describeChunk(plan.chunks[0], 'B1-R2-07')).toBe('Cards 1–75 → B1-R2-07 (new bag — new label) (first: Card 1 · last: Card 75)');
    expect(describeChunk(plan.chunks[1], 'B1-R2-08')).toBe('Cards 76–80 → B1-R2-08 (new bag — new label) (first: Card 76 · last: Card 80)');
  });

  it('wraps to the next row and box when a per-row limit is set', () => {
    const plan = autoFill(names(160), { boxId: 'box1', row: 4, position: 9 }, [], BOXES, { ...opts, maxBagsPerRow: 10 });
    expect(plan.chunks.map((c) => [c.boxNumber, c.row, c.position])).toEqual([
      [1, 4, 9],
      [1, 4, 10],
      [2, 1, 1],
    ]);
  });

  it("uses each box's own bags-per-row limit over the default", () => {
    const boxes: SlotBox[] = [
      { id: 'box1', number: 1, rows: 1, bagsPerRow: 2 },
      { id: 'box2', number: 2, rows: 2 },
    ];
    // Box 1 holds 2 per row; box 2 has no limit of its own, so the default (3) applies.
    const plan = autoFill(names(6 * 75), { boxId: 'box1', row: 1, position: 1 }, [], boxes, { ...opts, maxBagsPerRow: 3 });
    expect(plan.chunks.map((c) => [c.boxNumber, c.row, c.position])).toEqual([
      [1, 1, 1],
      [1, 1, 2],
      [2, 1, 1],
      [2, 1, 2],
      [2, 1, 3],
      [2, 2, 1],
    ]);
    // A box limit of 0 means no limit even when the default has one.
    const open = autoFill(names(3 * 75), { boxId: 'box1', row: 1, position: 1 }, [], [{ id: 'box1', number: 1, rows: 1, bagsPerRow: 0 }], { ...opts, maxBagsPerRow: 2 });
    expect(open.chunks.map((c) => c.position)).toEqual([1, 2, 3]);
  });

  it('lets a single row hold a different number of bags (thick bags)', () => {
    // Box limit 3, but row 1 only fits 2 and row 2 fits 4.
    const boxes: SlotBox[] = [{ id: 'box1', number: 1, rows: 3, bagsPerRow: 3, rowBags: { '1': 2, '2': 4 } }];
    const plan = autoFill(names(9 * 75), { boxId: 'box1', row: 1, position: 1 }, [], boxes, opts);
    expect(plan.chunks.map((c) => [c.row, c.position])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
      [2, 3],
      [2, 4],
      [3, 1],
      [3, 2],
      [3, 3],
    ]);
    // A full row refuses a new bag even though the box limit would allow it.
    expect(() => newBagPlan(names(5), boxes[0], 1, [bag('a', 1, 1, 10), bag('b', 1, 2, 10)], opts)).toThrow(/Row 1 .*full \(2 bags\)/);
  });

  it('refuses a new bag in a full row', () => {
    const bags = [bag('a', 1, 1, 10), bag('b', 1, 2, 10)];
    expect(() => newBagPlan(names(5), { id: 'box1', number: 1, rows: 4, bagsPerRow: 2 }, 1, bags, opts)).toThrow(/full/);
    expect(newBagPlan(names(5), { id: 'box1', number: 1, rows: 4, bagsPerRow: 3 }, 1, bags, opts).newBags[0]).toMatchObject({ position: 3 });
  });

  it('respects per-bag capacity and reserved space', () => {
    const bags = [bag('small', 1, 1, 0, { capacity: 10 }), bag('pulled', 1, 2, 50, { reserved: 20 })];
    const plan = autoFill(names(20), { boxId: 'box1', row: 1, position: 1 }, bags, BOXES, opts);
    expect(plan.chunks.map((c) => [c.position, c.count, c.kind])).toEqual([
      [1, 10, 'reuse'],
      [2, 5, 'existing'],
      [3, 5, 'new'],
    ]);
  });

  it('opens a new bag at the next free position of a row', () => {
    const bags = [bag('x', 3, 1, 10), bag('y', 3, 4, 10)];
    expect(nextFreePosition(bags, 'box1', 3)).toBe(5);
    const plan = newBagPlan(names(5), BOXES[0], 3, bags, opts);
    expect(plan.newBags[0]).toMatchObject({ row: 3, position: 5 });
  });

  it('maps rows of quantities onto chunks in order', () => {
    const plan = autoFill(names(10), { boxId: 'box1', row: 1, position: 1 }, [], BOXES, { ...opts, defaultCapacity: 4 });
    // rows: 3, 4, 3 copies
    expect(splitRowsByChunks([3, 4, 3], plan.chunks)).toEqual([
      { rowIndex: 0, chunkIndex: 0, quantity: 3 },
      { rowIndex: 1, chunkIndex: 0, quantity: 1 },
      { rowIndex: 1, chunkIndex: 1, quantity: 3 },
      { rowIndex: 2, chunkIndex: 1, quantity: 1 },
      { rowIndex: 2, chunkIndex: 2, quantity: 2 },
    ]);
  });
});

describe('row limits are never gone over', () => {
  const full = (box: string, row: number, n: number) => Array.from({ length: n }, (_, i) => ({ ...bag(`${box}-${row}-${i + 1}`, row, i + 1, 75), boxId: box }));
  const two: SlotBox[] = [
    { id: 'box1', number: 1, rows: 2, bagsPerRow: 3 },
    { id: 'box2', number: 2, rows: 1, bagsPerRow: 3 },
  ];

  it('stops with a clear message when every row is full, instead of adding a bag past the limit', () => {
    const bags = [...full('box1', 1, 3), ...full('box1', 2, 3), ...full('box2', 1, 3)];
    expect(() => autoFill(names(10), { boxId: 'box2', row: 1, position: 3 }, bags, two, opts)).toThrow(/boxes are full/);
    expect(() => recommendPlacement(names(10), bags, two, { ...opts, lastBagId: 'box2-1-3' })).toThrow(/boxes are full/);
  });

  it('goes round to the first box for room when the rows after are full', () => {
    const bags = [...full('box1', 1, 3), ...full('box1', 2, 2), ...full('box2', 1, 3)];
    const plan = autoFill(names(10), { boxId: 'box2', row: 1, position: 3 }, bags, two, opts);
    expect(plan.newBags.map((b) => [b.boxId, b.row, b.position])).toEqual([['box1', 2, 3]]);
    const rec = recommendPlacement(names(10), bags, two, { ...opts, lastBagId: 'box2-1-3' });
    expect(rec.newBags.map((b) => [b.boxId, b.row, b.position])).toEqual([['box1', 2, 3]]);
  });
});

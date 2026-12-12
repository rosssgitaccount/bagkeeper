import {
  freeSpace,
  makeChunk,
  BOXES_FULL,
  slotWalker,
  rowLimit,
  occupied,
  tempBagId,
  compareSlots,
  type AllocationChunk,
  type AllocationPlan,
  type NewBagSpec,
  type PlannerOptions,
  type SlotBag,
  type SlotBox,
} from '../storage/model';

export interface SlotRef {
  boxId: string;
  row: number;
  position: number;
}

/** First open bag with space, in box → row → position order. */
export function firstOpenSlot(bags: SlotBag[]): SlotRef | undefined {
  const open = bags.filter((b) => b.status === 'open' && freeSpace(b) > 0).sort(compareSlots);
  return open[0] ? { boxId: open[0].boxId, row: open[0].row, position: open[0].position } : undefined;
}

/** Next unused position in a box row (one past the highest existing position). */
export function nextFreePosition(bags: { boxId: string; row: number; position: number }[], boxId: string, row: number): number {
  let max = 0;
  for (const b of bags) if (b.boxId === boxId && b.row === row && b.position > max) max = b.position;
  return max + 1;
}

/**
 * Auto-fill: starting at a slot, fill each bag up to capacity in scan order, then continue to the next
 * positions, creating bags as needed. Existing bags that are full/reserved are skipped.
 *
 * @param names card name of each physical card (copy) in scan order
 */
export function autoFill(
  names: string[],
  start: SlotRef | undefined,
  bags: SlotBag[],
  boxes: SlotBox[],
  opts: PlannerOptions,
): AllocationPlan {
  const chunks: AllocationChunk[] = [];
  const newBags: NewBagSpec[] = [];
  const total = names.length;
  if (!total) return { chunks, newBags };
  if (!boxes.length) throw new Error('Create a box before importing into bags.');

  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const bySlot = new Map(bags.map((b) => [`${b.boxId}|${b.row}|${b.position}`, b]));
  let cursor: SlotRef = start ?? firstOpenSlot(bags) ?? { boxId: [...boxes].sort((a, b) => a.number - b.number)[0].id, row: 1, position: 1 };
  if (!boxById.has(cursor.boxId)) throw new Error('Start box not found.');

  let used = 0;
  let guard = 0;
  const step = slotWalker(boxes, opts.maxBagsPerRow);
  while (used < total) {
    if (++guard > 100000) throw new Error('Auto-fill could not find room.');
    const box = boxById.get(cursor.boxId)!;
    const existing = bySlot.get(`${cursor.boxId}|${cursor.row}|${cursor.position}`);
    if (existing) {
      const free = existing.status === 'open' ? freeSpace(existing) : 0;
      if (free > 0) {
        const take = Math.min(free, total - used);
        const before = occupied(existing);
        chunks.push(makeChunk({ ...existing }, before === 0 ? 'reuse' : 'existing', before, used, take, names));
        used += take;
      }
    } else {
      const spec: NewBagSpec = {
        tempId: tempBagId(),
        boxId: cursor.boxId,
        boxNumber: box.number,
        row: cursor.row,
        position: cursor.position,
        capacity: opts.defaultCapacity,
      };
      newBags.push(spec);
      const take = Math.min(spec.capacity, total - used);
      chunks.push(makeChunk({ id: spec.tempId, ...spec }, 'new', 0, used, take, names));
      used += take;
    }
    if (used < total) {
      const next = step(cursor);
      if (!next) throw new Error(BOXES_FULL);
      cursor = next;
    }
  }
  return { chunks, newBags };
}

/** Everything into one bag (existing or new), regardless of capacity. */
export function singleBag(names: string[], bag: SlotBag): AllocationPlan {
  if (!names.length) return { chunks: [], newBags: [] };
  const before = occupied(bag);
  const chunk = makeChunk(bag, before === 0 ? 'reuse' : 'existing', before, 0, names.length, names);
  return { chunks: [chunk], newBags: [] };
}

/** Everything into a brand-new bag at the next free position of a box row. */
export function newBagPlan(names: string[], box: SlotBox, row: number, bags: SlotBag[], opts: PlannerOptions): AllocationPlan {
  if (!names.length) return { chunks: [], newBags: [] };
  const position = nextFreePosition(bags, box.id, row);
  const limit = rowLimit(box, opts.maxBagsPerRow, row);
  if (limit && position > limit) throw new Error(`Row ${row} of box ${box.number} is full (${limit} bags). Pick another row, or raise that row's limit in Storage.`);
  const spec: NewBagSpec = {
    tempId: tempBagId(),
    boxId: box.id,
    boxNumber: box.number,
    row,
    position,
    capacity: opts.defaultCapacity,
  };
  return { chunks: [makeChunk({ id: spec.tempId, ...spec }, 'new', 0, 0, names.length, names)], newBags: [spec] };
}

/** For each chunk, how many copies of each source row land in it (rows expanded to copies in order). */
export function splitRowsByChunks(quantities: number[], chunks: AllocationChunk[]): { rowIndex: number; chunkIndex: number; quantity: number }[] {
  const out: { rowIndex: number; chunkIndex: number; quantity: number }[] = [];
  let rowIndex = 0;
  let leftInRow = quantities[0] ?? 0;
  chunks.forEach((chunk, chunkIndex) => {
    let need = chunk.count;
    while (need > 0 && rowIndex < quantities.length) {
      if (leftInRow === 0) {
        rowIndex += 1;
        leftInRow = quantities[rowIndex] ?? 0;
        continue;
      }
      const take = Math.min(need, leftInRow);
      const last = out[out.length - 1];
      if (last && last.rowIndex === rowIndex && last.chunkIndex === chunkIndex) last.quantity += take;
      else out.push({ rowIndex, chunkIndex, quantity: take });
      need -= take;
      leftInRow -= take;
    }
  });
  return out;
}

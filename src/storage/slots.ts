import type { Bag, Box, Entry } from '../db/types';
import type { SlotBag, SlotBox } from './model';

export function effectiveCapacity(bag: Bag, defaultCapacity: number): number {
  return bag.capacity && bag.capacity > 0 ? bag.capacity : defaultCapacity;
}

/** Physical and reserved card counts for every bag. */
export function bagCounts(entries: Entry[]): { physical: Map<string, number>; reserved: Map<string, number> } {
  const physical = new Map<string, number>();
  const reserved = new Map<string, number>();
  for (const e of entries) {
    if (e.locationType === 'bag') physical.set(e.locationId, (physical.get(e.locationId) ?? 0) + e.quantity);
    else if (e.locationType === 'out' && e.originLocationType === 'bag' && e.originLocationId) {
      reserved.set(e.originLocationId, (reserved.get(e.originLocationId) ?? 0) + e.quantity);
    }
  }
  return { physical, reserved };
}

export function computeSlotBags(bags: Bag[], boxes: Box[], entries: Entry[], defaultCapacity: number): SlotBag[] {
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const { physical, reserved } = bagCounts(entries);
  return bags.map((bag) => ({
    id: bag.id,
    boxId: bag.boxId,
    boxNumber: boxById.get(bag.boxId)?.number ?? 0,
    row: bag.row,
    position: bag.position,
    capacity: effectiveCapacity(bag, defaultCapacity),
    physical: physical.get(bag.id) ?? 0,
    reserved: reserved.get(bag.id) ?? 0,
    status: bag.status,
    reusable: bag.reusable,
  }));
}

export function toSlotBoxes(boxes: Box[]): SlotBox[] {
  return boxes.map((b) => ({ id: b.id, number: b.number, rows: b.rows, bagsPerRow: b.bagsPerRow, rowBags: b.rowBags }));
}

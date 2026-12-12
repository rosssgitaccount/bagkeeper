import type { BagStatus } from '../db/types';

/** A bag reduced to what the planner needs. Counts are numbers of cards (copies). */
export interface SlotBag {
  id: string;
  boxId: string;
  boxNumber: number;
  row: number;
  position: number;
  capacity: number;
  /** Cards physically in the bag. */
  physical: number;
  /** Cards pulled to a deck whose original location is this bag (space they still reserve). */
  reserved: number;
  status: BagStatus;
  reusable?: boolean;
}

export interface SlotBox {
  id: string;
  number: number;
  rows: number;
  /** Undefined = use the default limit; 0 = no limit. */
  bagsPerRow?: number;
  /** Per-row limits (row number → bags), overriding bagsPerRow. */
  rowBags?: Record<string, number>;
}

/**
 * Bags that fit in a row: the row's own limit, else the box's, else the default. 0 = no limit.
 * Without a row, the box's general limit.
 */
export function rowLimit(box: { bagsPerRow?: number; rowBags?: Record<string, number> } | undefined, fallback: number, row?: number): number {
  const own = row !== undefined ? box?.rowBags?.[String(row)] : undefined;
  if (typeof own === 'number' && own >= 0) return own;
  return box && typeof box.bagsPerRow === 'number' && box.bagsPerRow >= 0 ? box.bagsPerRow : fallback;
}

/** Whether any row of the box has its own limit. */
export function hasRowLimits(box: { rowBags?: Record<string, number> } | undefined): boolean {
  return Boolean(box?.rowBags && Object.values(box.rowBags).some((n) => typeof n === 'number'));
}

export interface NewBagSpec {
  /** Temporary id used by chunks until the real bag is created. */
  tempId: string;
  boxId: string;
  boxNumber: number;
  row: number;
  position: number;
  capacity: number;
}

export type ChunkKind = 'new' | 'topoff' | 'reuse' | 'existing';

export interface AllocationChunk {
  bagId: string;
  kind: ChunkKind;
  boxNumber: number;
  row: number;
  position: number;
  /** 1-based index of the first and last card (copy) of this chunk in scan order. */
  from: number;
  to: number;
  count: number;
  before: number;
  after: number;
  capacity: number;
  firstName: string;
  lastName: string;
  /** Set when the first/last card is one of several identical cards in a row (e.g. copy 3 of 4). */
  firstCopy?: { n: number; of: number };
  lastCopy?: { n: number; of: number };
  fills: boolean;
}

/** Where card `i` sits in its run of identical consecutive names, if the run has more than one card. */
export function copyInRun(names: string[], i: number): { n: number; of: number } | undefined {
  const name = names[i];
  if (name === undefined) return undefined;
  let start = i;
  while (start > 0 && names[start - 1] === name) start--;
  let end = i;
  while (end < names.length - 1 && names[end + 1] === name) end++;
  return end > start ? { n: i - start + 1, of: end - start + 1 } : undefined;
}

export interface AllocationPlan {
  chunks: AllocationChunk[];
  newBags: NewBagSpec[];
}

export interface PlannerOptions {
  defaultCapacity: number;
  /** 0 = unlimited positions per row. */
  maxBagsPerRow: number;
}

/** Space a bag can still take: capacity minus physical cards minus space reserved for pulled cards. */
export function freeSpace(bag: SlotBag): number {
  return Math.max(0, bag.capacity - bag.physical - bag.reserved);
}

export function occupied(bag: SlotBag): number {
  return bag.physical + bag.reserved;
}

export function compareSlots(a: { boxNumber: number; row: number; position: number }, b: { boxNumber: number; row: number; position: number }): number {
  return a.boxNumber - b.boxNumber || a.row - b.row || a.position - b.position;
}

/** 0 = same box and row as the reference bag, 1 = same box, 2 = elsewhere. */
export function proximity(bag: { boxId: string; row: number }, ref: { boxId: string; row: number } | undefined): number {
  if (!ref) return 2;
  if (bag.boxId === ref.boxId && bag.row === ref.row) return 0;
  if (bag.boxId === ref.boxId) return 1;
  return 2;
}

let tempCounter = 0;
export function tempBagId(): string {
  tempCounter += 1;
  return `new-bag-${tempCounter}`;
}

/**
 * Iterates slot positions after (boxId,row,position), moving to the next row/box when the row is full.
 * maxBagsPerRow is the default for boxes without their own limit. Null past the last row of the last
 * box: a row limit is never gone over (start again from the first box with firstSlot, or stop).
 */
export function nextSlotAfter(
  boxes: SlotBox[],
  slot: { boxId: string; row: number; position: number },
  maxBagsPerRow: number,
): { boxId: string; row: number; position: number } | null {
  const position = slot.position + 1;
  const sorted = [...boxes].sort((a, b) => a.number - b.number);
  const boxIdx = sorted.findIndex((b) => b.id === slot.boxId);
  const box = sorted[boxIdx];
  const limit = rowLimit(box, maxBagsPerRow, slot.row);
  if (!limit || position <= limit) return { ...slot, position };
  if (box && slot.row < box.rows) return { boxId: slot.boxId, row: slot.row + 1, position: 1 };
  const nextBox = sorted[boxIdx + 1];
  if (nextBox) return { boxId: nextBox.id, row: 1, position: 1 };
  return null;
}

/** The first position of the first box (where a search for room starts over). */
export function firstSlot(boxes: SlotBox[]): { boxId: string; row: number; position: number } | null {
  const first = [...boxes].sort((a, b) => a.number - b.number)[0];
  return first ? { boxId: first.id, row: 1, position: 1 } : null;
}

/**
 * Walks every position of every box once, starting after a slot and going round to the first box,
 * without going over any row limit. Null once it's back where it started (every row is full).
 */
export function slotWalker(boxes: SlotBox[], maxBagsPerRow: number) {
  const seen = new Set<string>();
  return (from: { boxId: string; row: number; position: number }) => {
    seen.add(`${from.boxId}|${from.row}|${from.position}`);
    const next = nextSlotAfter(boxes, from, maxBagsPerRow) ?? firstSlot(boxes);
    if (!next || seen.has(`${next.boxId}|${next.row}|${next.position}`)) return null;
    return next;
  };
}

export const BOXES_FULL = 'Your boxes are full: every row has as many bags as its limit allows. Add a box, raise a row limit in Storage, or put these cards in the Inbox for now.';

/** Plain-language instruction for one chunk of a physical stack. */
export function describeChunk(chunk: AllocationChunk, label: string): string {
  const range = chunk.from === chunk.to ? `Card ${chunk.from}` : `Cards ${chunk.from}–${chunk.to}`;
  // When a cut falls inside a run of identical cards, say which copy so the cut point is clear.
  const first = chunk.firstCopy && chunk.firstCopy.n > 1 ? `${chunk.firstName} (copy ${chunk.firstCopy.n} of ${chunk.firstCopy.of} in a row)` : chunk.firstName;
  const last =
    chunk.lastCopy && chunk.lastCopy.n < chunk.lastCopy.of
      ? `${chunk.lastName} (copy ${chunk.lastCopy.n} of ${chunk.lastCopy.of} in a row; the other ${chunk.lastCopy.of - chunk.lastCopy.n} go in the next bag)`
      : chunk.lastName;
  const names = chunk.from === chunk.to ? ` (${first})` : ` (first: ${first} · last: ${last})`;
  switch (chunk.kind) {
    case 'new':
      return `${range} → ${label} (new bag — new label)${names}`;
    case 'topoff':
      return `${range} → top off ${label} (${chunk.before}→${chunk.after})${names}`;
    case 'reuse':
      return `${range} → ${label} (reuse empty bag, 0→${chunk.after})${names}`;
    default:
      return `${range} → ${label} (${chunk.before}→${chunk.after})${names}`;
  }
}

export function makeChunk(
  bag: { id: string; boxNumber: number; row: number; position: number; capacity: number },
  kind: ChunkKind,
  before: number,
  startIndex: number,
  count: number,
  names: string[],
): AllocationChunk {
  const from = startIndex + 1;
  const to = startIndex + count;
  return {
    bagId: bag.id,
    kind,
    boxNumber: bag.boxNumber,
    row: bag.row,
    position: bag.position,
    from,
    to,
    count,
    before,
    after: before + count,
    capacity: bag.capacity,
    firstName: names[startIndex] ?? '',
    lastName: names[startIndex + count - 1] ?? '',
    firstCopy: copyInRun(names, startIndex),
    lastCopy: copyInRun(names, startIndex + count - 1),
    fills: before + count >= bag.capacity,
  };
}

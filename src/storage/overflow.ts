// "This bag is too full": keep the first N cards (from the front) and move the rest out of the back,
// into the following bags with room (filling each in turn) or to the Inbox.

export interface OverflowStack {
  entryId: string;
  quantity: number;
}

export interface OverflowTarget {
  id: string;
  free: number;
}

export interface OverflowMove {
  entryId: string;
  quantity: number;
  destType: 'bag' | 'inbox';
  destId: string;
}

/** A run of cards that goes to one place: positions are 1-based from the front of the bag. */
export interface OverflowStep {
  destType: 'bag' | 'inbox';
  destId: string;
  fromPos: number;
  toPos: number;
}

export function planOverflow(stacks: OverflowStack[], keep: number, targets: OverflowTarget[], mode: 'next' | 'inbox'): { moves: OverflowMove[]; steps: OverflowStep[]; moving: number } {
  const moves: OverflowMove[] = [];
  const steps: OverflowStep[] = [];
  const room = mode === 'next' ? targets.map((t) => ({ ...t })) : [];
  let t = 0;
  let pos = 0;
  let moving = 0;
  const addStep = (destType: OverflowStep['destType'], destId: string, from: number, to: number) => {
    const last = steps[steps.length - 1];
    if (last && last.destType === destType && last.destId === destId && last.toPos === from - 1) last.toPos = to;
    else steps.push({ destType, destId, fromPos: from, toPos: to });
  };
  for (const s of stacks) {
    const start = pos + 1;
    pos += s.quantity;
    let left = Math.max(0, pos - Math.max(keep, start - 1));
    let at = Math.max(start, keep + 1);
    moving += left;
    while (left > 0) {
      while (t < room.length && room[t].free <= 0) t++;
      const target = room[t];
      const take = target ? Math.min(left, target.free) : left;
      const destType = target ? 'bag' : 'inbox';
      const destId = target ? target.id : 'inbox';
      moves.push({ entryId: s.entryId, quantity: take, destType, destId });
      addStep(destType, destId, at, at + take - 1);
      if (target) target.free -= take;
      at += take;
      left -= take;
    }
  }
  return { moves, steps, moving };
}

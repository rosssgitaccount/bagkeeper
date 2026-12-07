import { describe, expect, it } from 'vitest';
import { formatMissing, groupPicks, isBasicLand, matchDecklist, planReturn, type InventoryItem } from './match';
import { parseTextList } from '../import/text';

let n = 0;
function inv(name: string, quantity: number, box: number, row: number, pos: number, extra: Partial<InventoryItem> = {}): InventoryItem {
  n++;
  return {
    entryId: `e${n}`,
    scryfallId: `${name}-id`,
    name,
    setCode: 'tst',
    collectorNumber: '1',
    finish: 'nonfoil',
    condition: 'NM',
    language: 'en',
    quantity,
    locationType: 'bag',
    locationId: `B${box}-R${row}-${String(pos).padStart(2, '0')}`,
    locSort: box * 1e6 + row * 1e3 + pos,
    locationLabel: `B${box}-R${row}-${String(pos).padStart(2, '0')}`,
    ...extra,
  };
}

const lines = (text: string) => parseTextList(text).rows.map((r) => ({ quantity: r.quantity, name: r.name, setCode: r.setCode, collectorNumber: r.collectorNumber, finish: r.finish }));
const opts = { exactPrinting: false, ignoreBasics: false };
const info = (items: InventoryItem[]) => (p: { locationId: string }) => {
  const i = items.find((x) => x.locationId === p.locationId)!;
  return { label: i.locationLabel, locSort: i.locSort };
};

describe('pick list', () => {
  it('groups picks by bag in walking order (box → row → position)', () => {
    const items = [inv('Sol Ring', 1, 2, 1, 3), inv('Lightning Bolt', 4, 1, 2, 7), inv('Counterspell', 1, 1, 1, 9), inv('Opt', 2, 1, 2, 1)];
    const res = matchDecklist(lines('1 Sol Ring\n4 Lightning Bolt\n1 Counterspell\n2 Opt'), items, opts);
    const groups = groupPicks(res.picks, info(items));
    expect(groups.map((g) => g.label)).toEqual(['B1-R1-09', 'B1-R2-01', 'B1-R2-07', 'B2-R1-03']);
  });

  it('sorts the inbox after every bag', () => {
    const items = [inv('Opt', 1, 0, 0, 0, { locationType: 'inbox', locationId: 'inbox', locSort: 1e9, locationLabel: 'Inbox' }), inv('Sol Ring', 1, 3, 4, 20)];
    const res = matchDecklist(lines('1 Opt\n1 Sol Ring'), items, opts);
    expect(groupPicks(res.picks, info(items)).map((g) => g.label)).toEqual(['B3-R4-20', 'Inbox']);
  });

  it('handles partial availability across several bags and reports the shortfall', () => {
    const items = [inv('Lightning Bolt', 1, 1, 1, 1), inv('Lightning Bolt', 2, 1, 1, 2)];
    const res = matchDecklist(lines('4 Lightning Bolt'), items, opts);
    expect(res.picks.map((p) => [p.locationId, p.quantity])).toEqual([
      ['B1-R1-02', 2],
      ['B1-R1-01', 1],
    ]);
    expect(res.missing).toEqual([{ quantity: 1, name: 'Lightning Bolt' }]);
    expect(res.lines[0]).toMatchObject({ quantity: 4, found: 3 });
  });

  it('matches any printing by default, but only the exact printing when asked', () => {
    const items = [inv('Sol Ring', 1, 1, 1, 1, { setCode: 'c21', collectorNumber: '263' }), inv('Sol Ring', 1, 1, 1, 2, { setCode: 'cmr', collectorNumber: '472' })];
    expect(matchDecklist(lines('2 Sol Ring (C21) 263'), items, opts).missing).toEqual([]);
    const exact = matchDecklist(lines('2 Sol Ring (C21) 263'), items, { ...opts, exactPrinting: true });
    expect(exact.picks.map((p) => p.locationId)).toEqual(['B1-R1-01']);
    expect(exact.missing).toEqual([{ quantity: 1, name: 'Sol Ring' }]);
  });

  it('matches double-faced cards by front face and merges duplicate lines', () => {
    const items = [inv('Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 2, 1, 1, 1)];
    const res = matchDecklist(lines('1 Fable of the Mirror-Breaker\n1 Fable of the Mirror-Breaker // Reflection of Kiki-Jiki'), items, opts);
    expect(res.picks).toHaveLength(1);
    expect(res.picks[0].quantity).toBe(2);
    expect(res.missing).toEqual([]);
  });

  it('never double-books copies across lines and ignores pulled (out) copies', () => {
    const items = [inv('Opt', 1, 1, 1, 1), inv('Opt', 5, 1, 1, 2, { locationType: 'out', locationId: 'deck' })];
    const res = matchDecklist(lines('1 Opt\n1 Opt'), items, opts);
    expect(res.picks.reduce((s, p) => s + p.quantity, 0)).toBe(1);
    expect(res.missing).toEqual([{ quantity: 1, name: 'Opt' }]);
  });

  it('can ignore basic lands', () => {
    const res = matchDecklist(lines('10 Mountain\n1 Snow-Covered Island\n1 Opt'), [], { ...opts, ignoreBasics: true });
    expect(res.missing).toEqual([{ quantity: 1, name: 'Opt' }]);
    expect(isBasicLand('Snow-Covered Island')).toBe(true);
    expect(isBasicLand('Island Sanctuary')).toBe(false);
  });

  it('formats the missing list as plain "qty name" lines', () => {
    expect(formatMissing([{ quantity: 1, name: 'Black Lotus' }, { quantity: 2, name: 'Mox Pearl' }])).toBe('1 Black Lotus\n2 Mox Pearl');
  });

  it('plans returns to original bags, falling back to the Inbox for deleted bags', () => {
    const outs = [
      { id: 'a', quantity: 2, originLocationType: 'bag' as const, originLocationId: 'bag1' },
      { id: 'b', quantity: 1, originLocationType: 'bag' as const, originLocationId: 'gone' },
      { id: 'c', quantity: 1, originLocationType: 'inbox' as const, originLocationId: 'inbox' },
    ];
    expect(planReturn(outs, new Set(['bag1']), 'original')).toEqual([
      { entryId: 'a', quantity: 2, destType: 'bag', destId: 'bag1' },
      { entryId: 'b', quantity: 1, destType: 'inbox', destId: 'inbox' },
      { entryId: 'c', quantity: 1, destType: 'inbox', destId: 'inbox' },
    ]);
    expect(planReturn(outs, new Set(['bag1']), 'inbox').every((m) => m.destType === 'inbox')).toBe(true);
  });
});

describe('pull a list in', () => {
  it('counts copies already there first, picks the rest from the bags, and lists what you lack', async () => {
    const { planPullInto, movesOf } = await import('./pullInto');
    const here = [inv('Sol Ring', 1, 0, 0, 0, { locationType: 'binder', locationId: 'binder' })];
    const bags = [inv('Sol Ring', 3, 1, 1, 2), inv('Lightning Bolt', 2, 1, 1, 1), inv('Opt', 1, 0, 0, 0, { locationType: 'inbox', locationId: 'inbox', locSort: 1e9 })];
    const plan = planPullInto(lines('2 Sol Ring\n4 Lightning Bolt\n1 Opt\n1 Black Lotus'), here, bags, opts);
    expect(plan.requested).toBe(8);
    expect(plan.already).toEqual([{ name: 'Sol Ring', quantity: 1 }]);
    expect(movesOf(plan.picks).sort((a, b) => a.entryId.localeCompare(b.entryId))).toEqual(
      [
        { entryId: bags[0].entryId, quantity: 1 },
        { entryId: bags[1].entryId, quantity: 2 },
        { entryId: bags[2].entryId, quantity: 1 },
      ].sort((a, b) => a.entryId.localeCompare(b.entryId)),
    );
    expect(plan.missing).toEqual([
      { quantity: 2, name: 'Lightning Bolt' },
      { quantity: 1, name: 'Black Lotus' },
    ]);
  });

  it("doesn't add missing cards that are already on the destination's wishlist", async () => {
    const { missingToWish } = await import('./pullInto');
    const key = (s: string) => s.toLowerCase();
    expect(missingToWish([{ quantity: 3, name: 'Opt' }, { quantity: 1, name: 'Bolt' }], new Map([['opt', 2]]), key)).toEqual([
      { quantity: 1, name: 'Opt' },
      { quantity: 1, name: 'Bolt' },
    ]);
  });
});

describe('pull a list in: which printing', () => {
  it('asks when you own more than one printing and the list does not say, then uses the one you pick', async () => {
    const { planPullInto, printKey } = await import('./pullInto');
    const jace = inv('Mystical Tutor', 1, 1, 1, 1, { scryfallId: 'ss1', setCode: 'ss1', collectorNumber: '4' });
    const dmr = inv('Mystical Tutor', 1, 1, 1, 5, { scryfallId: 'dmr', setCode: 'dmr', collectorNumber: '298' });
    const asked = planPullInto(lines('1 Mystical Tutor'), [], [jace, dmr], opts);
    expect(asked.questions).toHaveLength(1);
    expect(asked.questions[0].options.map((o) => o.scryfallId).sort()).toEqual(['dmr', 'ss1']);
    expect(asked.questions[0].chosen).toBeUndefined();
    const chosen = planPullInto(lines('1 Mystical Tutor'), [], [jace, dmr], opts, { 'mystical tutor': printKey(dmr) });
    expect(chosen.questions[0].chosen).toBe(printKey(dmr));
    expect(chosen.picks.map((p) => p.scryfallId)).toEqual(['dmr']);
  });

  it("doesn't ask when the list names the set, or when you only have one printing", async () => {
    const { planPullInto } = await import('./pullInto');
    const jace = inv('Mystical Tutor', 1, 1, 1, 1, { scryfallId: 'ss1', setCode: 'ss1', collectorNumber: '4' });
    const dmr = inv('Mystical Tutor', 1, 1, 1, 5, { scryfallId: 'dmr', setCode: 'dmr', collectorNumber: '298' });
    const named = planPullInto(lines('1 Mystical Tutor (DMR) 298'), [], [jace, dmr], opts);
    expect(named.questions).toEqual([]);
    expect(named.picks.map((p) => p.scryfallId)).toEqual(['dmr']);
    expect(planPullInto(lines('1 Mystical Tutor'), [], [dmr], opts).questions).toEqual([]);
  });

  it('takes the rest from your other printings when the chosen one is short', async () => {
    const { planPullInto, printKey } = await import('./pullInto');
    const a = inv('Lightning Bolt', 1, 1, 1, 1, { scryfallId: 'a' });
    const b = inv('Lightning Bolt', 3, 1, 1, 2, { scryfallId: 'b' });
    const plan = planPullInto(lines('2 Lightning Bolt'), [], [a, b], opts, { 'lightning bolt': printKey(a) });
    expect(plan.picks.map((p) => [p.scryfallId, p.quantity])).toEqual([
      ['a', 1],
      ['b', 1],
    ]);
    expect(plan.missing).toEqual([]);
  });
});

describe('Copy preference', () => {
  it('takes an English copy before a foreign one of the same card', () => {
    const inv = (entryId: string, language: string, quantity: number, locSort: number) => ({ entryId, scryfallId: 's', name: 'Hoarding Dragon', finish: 'nonfoil' as const, condition: 'NM' as const, language, quantity, locationType: 'bag' as const, locationId: 'b', locSort, locationLabel: 'B1' });
    const r = matchDecklist([{ quantity: 1, name: 'Hoarding Dragon', finish: 'nonfoil' }], [inv('ja', 'ja', 3, 1), inv('en', 'en', 1, 2)], { exactPrinting: false, ignoreBasics: false });
    expect(r.picks.map((p) => p.sourceEntryId)).toEqual(['en']);
  });
});

describe('exact printings and foils', () => {
  it('takes a foil of the named printing when there is no plain one, but a foil line wants a foil', () => {
    const items = [inv('Hinterland Harbor', 1, 1, 1, 1, { setCode: 'dom', collectorNumber: '240', finish: 'foil' })];
    expect(matchDecklist(lines('1 Hinterland Harbor (DOM) 240'), items, { ...opts, exactPrinting: true }).missing).toEqual([]);
    const plain = [inv('Hinterland Harbor', 1, 1, 1, 2, { setCode: 'dom', collectorNumber: '240' })];
    expect(matchDecklist(lines('1 Hinterland Harbor (DOM) 240 *F*'), plain, { ...opts, exactPrinting: true }).missing).toEqual([{ quantity: 1, name: 'Hinterland Harbor' }]);
  });
});

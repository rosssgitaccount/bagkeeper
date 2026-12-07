import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { BinderDef, CachedCard, Entry } from '../db/types';
import type { SearchItem } from '../search/matcher';
import { binderSnapshot, collectionSnapshot, newShareToken, scryfallImage, type ShareData } from './snapshot';

const share: { current: ShareData | null } = { current: null };
vi.mock('./api', () => ({
  fetchShare: vi.fn(async () => (share.current ? { data: share.current, updatedAt: '2026-11-30T12:00:00Z' } : null)),
  ShareSetupNeeded: class extends Error {},
}));

function item(id: string, name: string, quantity: number, extra: Partial<Entry> = {}, colors: string[] = ['U']): SearchItem {
  const card = { id, name, set: 'tst', set_name: 'Test', collector_number: '7', rarity: 'rare', colors, color_identity: colors, cmc: 1, type_line: 'Instant', prices: { usd: '2.50' }, layout: 'normal', fetchedAt: 0 } as CachedCard;
  const entry = { id: `e${id}`, scryfallId: id, locationType: 'bag', locationId: 'bag1', quantity, finish: 'nonfoil', condition: 'NM', language: 'en', tags: ['secret'], addedAt: 0, updatedAt: 0, notes: 'private note', ...extra } as Entry;
  return { entry, card, name, nameNorm: name.toLowerCase(), groupKey: id, locationLabel: 'B1-R1-01', locSort: 0 };
}

describe('share snapshots', () => {
  it('copies only what a viewer needs: no bags, tags or notes', () => {
    const data = collectionSnapshot([item('a', 'Counterspell', 2), item('a', 'Counterspell', 1, { locationId: 'bag2' }), item('b', 'Opt', 1, { locationType: 'out' })], { title: 'Mine', prices: true, includeDecks: false });
    expect(data.cards).toEqual([{ id: 'a', n: 'Counterspell', s: 'tst', c: '7', q: 3, p: 2.5, t: 'Instant', k: 'U', r: 'rare' }]);
    const json = JSON.stringify(data);
    expect(json).not.toContain('B1-R1-01');
    expect(json).not.toContain('secret');
    expect(json).not.toContain('private note');
    expect(collectionSnapshot([item('b', 'Opt', 1, { locationType: 'out' })], { title: 'x', prices: false, includeDecks: true }).cards[0].p).toBeUndefined();
  });

  it('keeps binder pockets and layout', () => {
    const binder: BinderDef = { id: 'binder', name: 'Trade', cols: 2, rows: 1, type: 'fixed', sheets: 5, sort: 'color', stackCopies: false, sectionPages: true, createdAt: 0 };
    const data = binderSnapshot(binder, [item('a', 'Counterspell', 2, { locationType: 'binder', binderSlots: [0, 3] })], { title: 'Trade', prices: true });
    expect(data.binder).toEqual({ cols: 2, rows: 1, sheets: 5, type: 'fixed', stack: false });
    expect(data.cards[0]).toMatchObject({ slots: [0, 3], sec: 'Blue' });
  });

  it('makes long random tokens and Scryfall picture links', () => {
    const t = newShareToken();
    expect(t).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(newShareToken()).not.toBe(t);
    expect(scryfallImage('1ede3080-8c47-48a0-b757-92c3fa91fac0')).toBe('https://cards.scryfall.io/normal/front/1/e/1ede3080-8c47-48a0-b757-92c3fa91fac0.jpg');
  });
});

describe('shared view', () => {
  const view = async () => {
    const { default: SharedView } = await import('../features/share/SharedView');
    render(
      <MemoryRouter initialEntries={['/s/abcdefghijklmnopqrstuvwx']}>
        <Routes>
          <Route path="/s/:token" element={<SharedView />} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it('shows a binder page by page, with empty pockets', async () => {
    share.current = {
      v: 1,
      kind: 'binder',
      title: 'Trade binder',
      binder: { cols: 2, rows: 1, sheets: 2, type: 'fixed', stack: false },
      cards: [{ id: 'a1', n: 'Counterspell', s: 'tst', c: '7', q: 2, p: 2.5, slots: [0, 3], sec: 'Blue' }],
    };
    await view();
    expect(await screen.findByText('Trade binder')).toBeTruthy();
    expect(screen.getByText(/2 cards · about \$5\.00/)).toBeTruthy();
    expect(screen.getAllByAltText('Counterspell')).toHaveLength(1);
    expect(screen.getAllByLabelText('Empty pocket')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Next page'));
    expect(screen.getAllByAltText('Counterspell')).toHaveLength(1);
  });

  it('opens a card big and steps through the binder, turning the page', async () => {
    share.current = {
      v: 1,
      kind: 'binder',
      title: 'Trade binder',
      binder: { cols: 2, rows: 1, sheets: 2, type: 'fixed', stack: false },
      cards: [
        { id: 'a1', n: 'Counterspell', s: 'tst', c: '7', q: 1, p: 2.5, slots: [0] },
        { id: 'b2', n: 'Opt', s: 'tst', c: '8', q: 1, slots: [3] },
      ],
    };
    await view();
    fireEvent.click(await screen.findByAltText('Counterspell'));
    const dialog = screen.getByRole('dialog', { name: 'Counterspell' });
    expect(dialog.textContent).toContain('1 / 2');
    expect(dialog.textContent).toContain('page 1');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Opt' }).textContent).toContain('page 2');
    // The binder turned to page 2 behind it.
    expect(screen.getByLabelText('Go to page')).toHaveProperty('value', '2');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says so when a link no longer works', async () => {
    share.current = null;
    await view();
    expect(await screen.findByText(/doesn’t work any more/)).toBeTruthy();
  });
});

describe('opening a share', () => {
  it('keeps only valid cards and fields from whatever the cloud returns', async () => {
    const { cleanShareData } = await import('./snapshot');
    expect(cleanShareData(null)).toBeNull();
    expect(cleanShareData({ kind: 'nope', cards: [] })).toBeNull();
    const d = cleanShareData({
      kind: 'binder',
      title: 42,
      binder: { cols: 99, rows: -3, sheets: 'x' },
      cards: [
        { id: 'not-a-uuid', n: 'Bad' },
        { id: 'B7B1A1B3-1D8B-4B8B-8F8B-0E3F5D0B6B3E', n: 'Sol Ring', s: { evil: true }, q: 1e9, f: 'shiny', k: 'U<script>', slots: [0, 3.5, -1, 1e9, 7], p: -5 },
      ],
    })!;
    expect(d.title).toBe('Shared cards');
    expect(d.binder).toEqual({ cols: 6, rows: 1, sheets: 0, type: 'ring', stack: false });
    expect(d.cards).toHaveLength(1);
    expect(d.cards[0]).toEqual({ id: 'b7b1a1b3-1d8b-4b8b-8f8b-0e3f5d0b6b3e', n: 'Sol Ring', s: '', c: '', q: 9999, k: 'U', slots: [0, 7] });
  });
});

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FilterChips } from './FilterChips';
import { BagLabel } from './BagLabel';
import { FillBar } from './FillBar';
import { ManaCost } from './ManaCost';
import { Onboarding } from '../features/onboarding/Onboarding';
import { db } from '../db/db';
import { clearLocalDatabase } from '../db/backup';
import { DEFAULT_THRESHOLDS } from '../storage/health';

beforeEach(async () => {
  await clearLocalDatabase();
});

describe('FilterChips', () => {
  it('toggles values on and off', () => {
    const onChange = vi.fn();
    const { rerender } = render(<FilterChips label="Color" options={[{ value: 'R', label: 'Red' }, { value: 'U', label: 'Blue' }]} selected={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Red' }));
    expect(onChange).toHaveBeenLastCalledWith(['R']);
    rerender(<FilterChips label="Color" options={[{ value: 'R', label: 'Red' }, { value: 'U', label: 'Blue' }]} selected={['R']} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Red' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('BagLabel', () => {
  it('renders the bag id as a sticker, optionally as a link', () => {
    render(
      <MemoryRouter>
        <BagLabel label="B1-R2-07" to="/bag/B1-R2-07" />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'B1-R2-07' });
    expect(link).toHaveAttribute('href', '/bag/B1-R2-07');
    expect(link.className).toContain('label-tag');
  });
});

describe('FillBar', () => {
  it('shows physical and reserved segments', () => {
    render(<FillBar bag={{ physical: 30, reserved: 15, capacity: 75 }} thresholds={DEFAULT_THRESHOLDS} />);
    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('aria-valuenow', '45');
    const segs = meter.firstElementChild!.children;
    expect((segs[0] as HTMLElement).style.width).toBe('40%');
    expect((segs[1] as HTMLElement).style.width).toBe('20%');
  });
});

describe('ManaCost', () => {
  it('renders one pip per symbol', () => {
    render(<ManaCost cost="{2}{R}{R}" />);
    expect(screen.getByLabelText('Mana cost {2}{R}{R}').textContent).toBe('2RR');
  });
});

describe('Onboarding', () => {
  it('walks through 3 screens and creates Box 1 (Monster, 4 rows)', async () => {
    render(<Onboarding />);
    expect(screen.getByText('Chaos sorting, indexed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Every bag has an ID')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Box 1' }));
    });
    await waitFor(async () => expect(await db.boxes.count()).toBe(1));
    const box = (await db.boxes.toArray())[0];
    expect(box).toMatchObject({ number: 1, name: 'Box 1', type: 'monster3200', rows: 4 });
    expect((await db.meta.get('onboarded'))?.value).toBe(true);
  });

  it('can be skipped', async () => {
    render(<Onboarding />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    });
    await waitFor(async () => expect((await db.meta.get('onboarded'))?.value).toBe(true));
  });
});

describe('PasswordInput', () => {
  it('shows and hides the password with the eye button', async () => {
    const { PasswordInput } = await import('./PasswordInput');
    render(<PasswordInput aria-label="Password" defaultValue="secret123" />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });
});

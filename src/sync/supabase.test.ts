import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdapter } from './supabase';

/** A client whose table key is `key`: upserts with another conflict target fail like Postgres does (42P10). */
function fakeClient(key: string) {
  const calls: string[] = [];
  const client = {
    from: () => ({
      upsert: async (_rows: unknown, opts: { onConflict: string }) => {
        calls.push(opts.onConflict);
        return { error: opts.onConflict === key ? null : { code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' } };
      },
    }),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row = { id: 'r1', data: { id: 'r1', updatedAt: 1 }, deleted: false, updated_at: '' };

describe('supabase adapter', () => {
  it('pushes by (user_id, id) once migration 003 has run, and falls back to id before it', async () => {
    const before = fakeClient('id');
    await supabaseAdapter(before.client, 'u1').upsert('entries', [row]);
    expect(before.calls).toEqual(['user_id,id', 'id']);
    // Remembered: the next push goes straight to the key that works.
    await supabaseAdapter(before.client, 'u1').upsert('entries', [row]);
    expect(before.calls.slice(2)).toEqual(['id']);

    const after = fakeClient('user_id,id');
    await supabaseAdapter(after.client, 'u1').upsert('entries', [row]);
    expect(after.calls).toEqual(['id', 'user_id,id']);
  });
});

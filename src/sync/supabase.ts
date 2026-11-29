import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { SyncedTable } from '../db/types';
import { SYNCED_TABLES } from '../db/types';
import type { RemoteAdapter } from './engine';
import { REMOTE_TABLE, type RemoteRow } from './merge';

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

/** Sync features are hidden unless both env vars are set. */
export const syncConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && /^https?:\/\//.test(SUPABASE_URL));

let clientPromise: Promise<SupabaseClient> | null = null;

/** Lazily loads supabase-js so signed-out/unconfigured users don't pay for it. */
export function getSupabase(): Promise<SupabaseClient> {
  if (!syncConfigured) return Promise.reject(new Error('Sync is not configured'));
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'bagkeeper-auth' },
        realtime: { params: { eventsPerSecond: 5 } },
      }),
    );
  }
  return clientPromise;
}

export function supabaseAdapter(client: SupabaseClient, userId: string): RemoteAdapter {
  return {
    async upsert(table: SyncedTable, rows: RemoteRow[]) {
      const payload = rows.map((r) => ({ id: r.id, user_id: userId, data: r.data, updated_at: r.updated_at, deleted: r.deleted }));
      const { error } = await client.from(REMOTE_TABLE[table]).upsert(payload, { onConflict: 'id' });
      if (error) throw new Error(`Push ${table} failed: ${error.message}`);
    },
    async pullSince(table: SyncedTable, since: string | null, limit: number) {
      let q = client.from(REMOTE_TABLE[table]).select('id,data,updated_at,deleted').eq('user_id', userId).order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(limit);
      if (since) q = q.gt('updated_at', since);
      const { data, error } = await q;
      if (error) throw new Error(`Pull ${table} failed: ${error.message}`);
      return (data ?? []) as RemoteRow[];
    },
    async purgeTombstones(table: SyncedTable, beforeIso: string) {
      const { error } = await client.from(REMOTE_TABLE[table]).delete().eq('user_id', userId).eq('deleted', true).lt('updated_at', beforeIso);
      if (error) console.warn(`Tombstone cleanup for ${table} failed`, error.message);
    },
    subscribe(onChange: () => void) {
      let channel = client.channel(`bagkeeper-${userId}`);
      for (const table of SYNCED_TABLES) {
        channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: REMOTE_TABLE[table], filter: `user_id=eq.${userId}` }, () => onChange());
      }
      channel.subscribe();
      return () => {
        void client.removeChannel(channel);
      };
    },
  };
}

export async function getSession(): Promise<Session | null> {
  const client = await getSupabase();
  const { data } = await client.auth.getSession();
  return data.session;
}

export function authRedirectUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export async function sendMagicLink(email: string): Promise<void> {
  const client = await getSupabase();
  const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: authRedirectUrl(), shouldCreateUser: true } });
  if (error) throw new Error(error.message);
}

/** Sign in with the 6-digit code from the email (works when the link opens in another browser). */
export async function verifyEmailCode(email: string, token: string): Promise<void> {
  const client = await getSupabase();
  const { error } = await client.auth.verifyOtp({ email, token: token.trim(), type: 'email' });
  if (error) throw new Error(error.message);
}

export async function signOutSupabase(): Promise<void> {
  const client = await getSupabase();
  await client.auth.signOut();
}

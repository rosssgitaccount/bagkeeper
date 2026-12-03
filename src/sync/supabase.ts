import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { SyncedTable } from '../db/types';
import { SETTINGS_ID, SYNCED_TABLES } from '../db/types';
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
    clientPromise = import('@supabase/supabase-js')
      .then(({ createClient }) =>
        createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'bagkeeper-auth' },
          realtime: { params: { eventsPerSecond: 5 } },
        }),
      )
      .catch((err) => {
        // Don't keep a failed load (offline, or an old version after an update): try again next time.
        clientPromise = null;
        throw err;
      });
  }
  return clientPromise;
}

/**
 * Row ids are the cloud tables' primary key, shared by every account. Ids are random UUIDs except the
 * one settings row, which has the same fixed id on every device; in the cloud it's stored under the
 * account's own id instead, so each account gets its own settings row (with the fixed id, a second
 * account could never save its settings). On this device it keeps the fixed id.
 */
export function remoteRowId(table: SyncedTable, id: string, userId: string): string {
  return table === 'settings' && id === SETTINGS_ID ? userId : id;
}

export function localRows(table: SyncedTable, rows: RemoteRow[], userId: string): RemoteRow[] {
  if (table !== 'settings') return rows;
  return rows
    .filter((r) => r.id === userId || (r.id === SETTINGS_ID && !r.deleted))
    .map((r) => ({ ...r, id: SETTINGS_ID, data: r.data ? { ...r.data, id: SETTINGS_ID } : r.data }));
}

/**
 * The cloud tables' key: (user_id, id) once supabase/migrations/003_multi_user.sql has run, id alone
 * before. Postgres answers 42P10 when the conflict target isn't the table's key; then the other one is used
 * (and remembered for this session).
 */
let conflictTarget: 'user_id,id' | 'id' = 'user_id,id';

export function supabaseAdapter(client: SupabaseClient, userId: string): RemoteAdapter {
  return {
    async upsert(table: SyncedTable, rows: RemoteRow[]) {
      const payload = rows.map((r) => ({ id: remoteRowId(table, r.id, userId), user_id: userId, data: r.data, updated_at: r.updated_at, deleted: r.deleted }));
      let { error } = await client.from(REMOTE_TABLE[table]).upsert(payload, { onConflict: conflictTarget });
      if (error?.code === '42P10') {
        conflictTarget = conflictTarget === 'id' ? 'user_id,id' : 'id';
        ({ error } = await client.from(REMOTE_TABLE[table]).upsert(payload, { onConflict: conflictTarget }));
      }
      if (error) throw new Error(`Push ${table} failed: ${error.message}`);
    },
    async pullSince(table: SyncedTable, since: string | null, limit: number) {
      let q = client.from(REMOTE_TABLE[table]).select('id,data,updated_at,deleted').eq('user_id', userId).order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(limit);
      if (since) q = q.gt('updated_at', since);
      const { data, error } = await q;
      if (error) throw new Error(`Pull ${table} failed: ${error.message}`);
      return localRows(table, (data ?? []) as RemoteRow[], userId);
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

/**
 * Email + password sign-in. Works the same in every browser and in an installed home-screen app,
 * because nothing depends on opening an email link in a particular browser.
 */
export async function signInWithPassword(email: string, password: string): Promise<void> {
  const client = await getSupabase();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    if (/email not confirmed/i.test(error.message)) throw new Error('Confirm your email first: open the link Supabase emailed you, then sign in here.');
    if (/invalid login credentials/i.test(error.message)) throw new Error('Wrong email or password. New here? Use "Create account".');
    throw new Error(error.message);
  }
}

/** Creates an account. Returns 'signed-in', or 'confirm-email' when the email must be confirmed first. */
export async function signUpWithPassword(email: string, password: string): Promise<'signed-in' | 'confirm-email'> {
  const client = await getSupabase();
  const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: authRedirectUrl(), data: { has_password: true } } });
  if (error) throw new Error(error.message);
  return data.session ? 'signed-in' : 'confirm-email';
}

/**
 * Sets the password of the signed-in account (e.g. one created with an email link, or after a
 * reset link). Records in the account that a password exists, so later changes ask for it.
 */
export async function setAccountPassword(password: string): Promise<void> {
  const client = await getSupabase();
  const { error } = await client.auth.updateUser({ password, data: { has_password: true } });
  if (error) {
    if (/different from the old password/i.test(error.message)) throw new Error('That is already your password.');
    throw new Error(error.message);
  }
}

/** Changes the password, after checking the current one. */
export async function changePassword(email: string, current: string, next: string): Promise<void> {
  const client = await getSupabase();
  const check = await client.auth.signInWithPassword({ email, password: current });
  if (check.error) throw new Error(/invalid login credentials/i.test(check.error.message) ? 'Your current password is wrong.' : check.error.message);
  await setAccountPassword(next);
}

/** Whether this account has a password (set through Bagkeeper). */
export async function getHasPassword(): Promise<boolean> {
  const client = await getSupabase();
  const { data } = await client.auth.getUser();
  return data.user?.user_metadata?.has_password === true;
}

/** Emails a link that opens Bagkeeper ready to choose a new password. */
export async function sendPasswordReset(email: string): Promise<void> {
  const client = await getSupabase();
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: `${authRedirectUrl()}?recovery=1` });
  if (error) throw new Error(error.message);
}

/**
 * Deletes the signed-in account and everything it has in the cloud (cards, settings, share links).
 * Needs supabase/migrations/003_multi_user.sql.
 */
export async function deleteAccount(): Promise<void> {
  const client = await getSupabase();
  const { error } = await client.rpc('bagkeeper_delete_account');
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message)) {
      throw new Error("Account deletion isn't set up on the server yet: run supabase/migrations/003_multi_user.sql in the Supabase SQL editor (see README, Set up sync).");
    }
    throw new Error(error.message);
  }
  // The account is gone; drop this device's session too (the server may already refuse it).
  await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
}

export async function signOutSupabase(): Promise<void> {
  const client = await getSupabase();
  await client.auth.signOut();
}

import { SyncEngine } from './engine';
import { getSupabase, supabaseAdapter, syncConfigured, signOutSupabase } from './supabase';

export const syncEngine = new SyncEngine(syncConfigured);

/** True once sync is wired up (client loaded, auth listener in place). */
let booted = false;
let booting: Promise<void> | null = null;
let retryListeners = false;
let startFor: ((userId: string | null, email?: string) => Promise<void>) | null = null;

/** Set when the app was opened from a password reset link, so Settings offers "Choose a new password". */
export const PASSWORD_RECOVERY_KEY = 'bk-password-recovery';

/**
 * Wires auth state to the sync engine. Safe to call when sync isn't configured (no-op) and safe to call
 * again: if starting failed (e.g. the app opened offline, or right after an update), the next call, the
 * next time the device is online or the app gets focus, tries again.
 */
export function bootSync(): Promise<void> {
  if (!syncConfigured || booted) return Promise.resolve();
  booting ??= doBoot().finally(() => {
    booting = null;
  });
  return booting;
}

async function doBoot(): Promise<void> {
  if (!retryListeners) {
    retryListeners = true;
    const retry = () => {
      if (!booted) void bootSync();
    };
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && retry());
  }
  if (new URLSearchParams(window.location.search).get('recovery') === '1') {
    try {
      sessionStorage.setItem(PASSWORD_RECOVERY_KEY, '1');
    } catch {
      /* ignore */
    }
    window.location.hash = '#/settings';
  }
  try {
    const client = await getSupabase();
    let currentUser: string | null = null;
    startFor = async (userId: string | null, email?: string) => {
      if (userId === currentUser) return;
      currentUser = userId;
      if (!userId) {
        syncEngine.signOut();
        return;
      }
      await syncEngine.start(supabaseAdapter(client, userId), userId, email);
    };
    client.auth.onAuthStateChange((_event, session) => {
      // Defer: supabase-js recommends not awaiting other supabase calls inside this callback.
      setTimeout(() => void startFor?.(session?.user.id ?? null, session?.user.email).catch((e) => console.warn('sync start failed', e)), 0);
    });
    booted = true;
    const { data } = await client.auth.getSession();
    await startFor(data.session?.user.id ?? null, data.session?.user.email);
    // Clean the ?code= left by the magic-link redirect.
    if (window.location.search.includes('code=') || window.location.search.includes('recovery=')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
    }
    window.addEventListener('online', () => syncEngine.schedule(0));
    window.addEventListener('offline', () => void syncEngine.syncNow());
    window.addEventListener('focus', () => syncEngine.schedule(0));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncEngine.schedule(0);
    });
  } catch (err) {
    console.warn('Sync could not start; will try again', err);
  }
}

/**
 * Right after signing in: start syncing for the new session, without waiting for the auth event
 * (which never comes if starting failed earlier).
 */
export async function syncAfterSignIn(): Promise<void> {
  await bootSync();
  if (!booted || !startFor) throw new Error("Signed in, but sync couldn't start. Check your connection and reopen the app.");
  const client = await getSupabase();
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error("The sign-in didn't stick on this device. Try again; if it keeps happening, this browser may be blocking site storage.");
  await startFor(data.session.user.id, data.session.user.email);
}

export async function signOut(): Promise<void> {
  await signOutSupabase();
  syncEngine.signOut();
}

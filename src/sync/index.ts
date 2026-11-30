import { SyncEngine } from './engine';
import { getSupabase, supabaseAdapter, syncConfigured, signOutSupabase } from './supabase';

export const syncEngine = new SyncEngine(syncConfigured);

let booted = false;

/** Set when the app was opened from a password reset link, so Settings offers "Choose a new password". */
export const PASSWORD_RECOVERY_KEY = 'bk-password-recovery';

/** Wires auth state to the sync engine. Safe to call when sync isn't configured (no-op). */
export async function bootSync(): Promise<void> {
  if (!syncConfigured || booted) return;
  booted = true;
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
    const startFor = async (userId: string | null, email?: string) => {
      if (userId === currentUser) return;
      currentUser = userId;
      if (!userId) {
        syncEngine.signOut();
        return;
      }
      await syncEngine.start(supabaseAdapter(client, userId), userId, email);
    };
    const { data } = await client.auth.getSession();
    await startFor(data.session?.user.id ?? null, data.session?.user.email);
    client.auth.onAuthStateChange((_event, session) => {
      // Defer: supabase-js recommends not awaiting other supabase calls inside this callback.
      setTimeout(() => void startFor(session?.user.id ?? null, session?.user.email).catch((e) => console.warn('sync start failed', e)), 0);
    });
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
    console.warn('Sync could not start', err);
  }
}

export async function signOut(): Promise<void> {
  await signOutSupabase();
  syncEngine.signOut();
}

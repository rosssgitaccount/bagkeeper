import { useEffect, useState } from 'react';
import { PasswordInput } from '../../components/PasswordInput';
import { Spinner } from '../../components/FillBar';
import { changePassword, getHasPassword, sendPasswordReset, setAccountPassword } from '../../sync/supabase';
import { PASSWORD_RECOVERY_KEY } from '../../sync';

/**
 * Password for the sync account:
 *  - no password yet (signed up with an email link): set one;
 *  - password set: change it with the current password, or email a reset link;
 *  - opened from a reset link: choose a new one without the old.
 */
export function PasswordSettings({ email }: { email: string }) {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [recovery, setRecovery] = useState(() => {
    try {
      return sessionStorage.getItem(PASSWORD_RECOVERY_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getHasPassword()
      .then((v) => !cancelled && setHasPassword(v))
      .catch(() => !cancelled && setHasPassword(false));
    return () => {
      cancelled = true;
    };
  }, [email]);

  const mode: 'set' | 'change' | 'recover' = recovery ? 'recover' : hasPassword ? 'change' : 'set';
  const needsCurrent = mode === 'change';
  const ready = next.length >= 8 && next2.length >= 8 && (!needsCurrent || current.length > 0);

  const done = (message: string) => {
    setCurrent('');
    setNext('');
    setNext2('');
    setHasPassword(true);
    setRecovery(false);
    try {
      sessionStorage.removeItem(PASSWORD_RECOVERY_KEY);
    } catch {
      /* ignore */
    }
    setNotice(message);
  };

  if (hasPassword === null && !recovery) return null;

  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-line pt-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next !== next2) {
            setError("The two new passwords don't match.");
            return;
          }
          setBusy(true);
          setError(null);
          setNotice(null);
          try {
            if (needsCurrent) await changePassword(email, current, next);
            else await setAccountPassword(next);
            done(
              mode === 'change'
                ? 'Password changed. Use the new one next time you sign in.'
                : `Password saved. On your other devices: Settings → Cloud sync → Email + password, sign in as ${email}.`,
            );
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="text-sm font-medium">{mode === 'change' ? 'Change password' : mode === 'recover' ? 'Choose a new password' : 'Set a password'}</div>
        <p className="text-xs text-muted">
          {mode === 'change'
            ? 'Enter your current password, then the new one twice.'
            : mode === 'recover'
              ? 'You opened a password reset link. Choose a new password for this account.'
              : 'Signed in with an email link? Set a password here, then sign in on your phone with your email and this password (no link needed).'}
        </p>
        {needsCurrent && (
          <PasswordInput autoComplete="current-password" required placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} aria-label="Current password" />
        )}
        <PasswordInput autoComplete="new-password" minLength={8} required placeholder="New password (8+ characters)" value={next} onChange={(e) => setNext(e.target.value)} aria-label="New password" />
        <PasswordInput autoComplete="new-password" minLength={8} required placeholder="New password again" value={next2} onChange={(e) => setNext2(e.target.value)} aria-label="Repeat new password" />
        <button className="btn self-start" disabled={busy || !ready}>
          {busy ? <Spinner /> : null} {mode === 'change' ? 'Change password' : 'Save password'}
        </button>
      </form>
      {mode === 'change' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Forgot your current password?</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              setNotice(null);
              try {
                await sendPasswordReset(email);
                setNotice(`Reset link sent to ${email}. Open it in this browser and you can choose a new password without the old one.`);
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Email me a reset link
          </button>
        </div>
      )}
      {notice && <p className="text-sm text-ok">{notice}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

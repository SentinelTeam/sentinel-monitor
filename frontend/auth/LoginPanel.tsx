'use client';
// The sign-in page: one button. Who may come in is decided on the server (lib/authPolicy.ts), so the page does not ask for anything else.
import { useState } from 'react';
import { authClient } from '../lib/authClient';

// What Better Auth sends back in ?error= when the sign-in did not end in a session.
function explain(error: string | undefined): string {
  if (!error) return '';
  if (error === 'access_denied') return 'The sign-in was cancelled.';
  return 'That account is not allowed in. Sign in with the account you were given access with, or ask an administrator to add your address.';
}

export function LoginPanel({ next, error }: { next: string; error?: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function signIn() {
    setBusy(true);
    setProblem('');
    const r = await authClient.signIn.social({
      provider: 'google',
      callbackURL: next,
      errorCallbackURL: `/login?next=${encodeURIComponent(next)}&error=1`,
    });
    if (r.error) {
      setProblem(r.error.message || 'Could not start the sign-in. Try again.');
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <span className="wordmark">SENTINEL</span>
      <h1>Sign in</h1>
      <p className="muted">Sign in with your Google account. What you can open depends on your role.</p>
      <button type="button" className="st-btn primary login-btn" onClick={signIn} disabled={busy}>
        {busy ? 'Opening Google…' : 'Continue with Google'}
      </button>
      {(problem || error) && (
        <p className="warn login-error" role="alert">
          {problem || explain(error)}
        </p>
      )}
    </main>
  );
}

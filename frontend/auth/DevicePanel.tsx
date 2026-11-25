'use client';
// The page that signs in a terminal: it shows the code the terminal printed and asks the person whether that is theirs. Approving gives the
// terminal a session of this person (their role, until they sign it out or it runs out), so the page says so before the button.
import { useEffect, useState } from 'react';
import { authClient } from '../lib/authClient';
import { codeProblem, shownCode } from './deviceCode';

type Step = 'ask' | 'checking' | 'ready' | 'approved' | 'denied';

export function DevicePanel({ code, email, role }: { code?: string; email: string; role: string }) {
  const [typed, setTyped] = useState('');
  const [step, setStep] = useState<Step>(code ? 'checking' : 'ask');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  // Opening the code is what ties it to this person: only who opened it may approve it (the API's rule).
  useEffect(() => {
    if (!code) return;
    let current = true;
    authClient.device({ query: { user_code: code } }).then((r) => {
      if (!current) return;
      const wrong = codeProblem(r.error ? r.error.error || 'unknown' : null, r.data?.status);
      if (wrong) setProblem(wrong);
      setStep(wrong ? 'ask' : 'ready');
    });
    return () => {
      current = false;
    };
  }, [code]);

  async function answer(yes: boolean) {
    if (!code) return;
    setBusy(true);
    setProblem('');
    const r = yes
      ? await authClient.device.approve({ userCode: code })
      : await authClient.device.deny({ userCode: code });
    setBusy(false);
    if (r.error)
      return setProblem(
        r.error.error_description || 'That did not work. Ask the terminal for a new code (pnpm tui login).',
      );
    setStep(yes ? 'approved' : 'denied');
  }

  return (
    <main className="login">
      <span className="wordmark">SENTINEL</span>
      <h1>Sign in a terminal</h1>
      {step === 'ask' && (
        <form action="/device" method="get">
          <p className="muted">Type the code your terminal shows after `pnpm tui login`.</p>
          <p>
            <input
              name="user_code"
              className="device-code-input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="XXXX-XXXX"
              autoComplete="off"
              autoFocus
              aria-label="The code your terminal shows"
            />
          </p>
          <button type="submit" className="st-btn primary login-btn" disabled={!typed.trim()}>
            Continue
          </button>
        </form>
      )}
      {step === 'checking' && <p className="muted">Checking the code…</p>}
      {step === 'ready' && (
        <>
          <p className="device-code mono">{shownCode(code!)}</p>
          <p>
            A terminal is asking to sign in as <strong>{email}</strong> ({role}). Approve only if you started it
            yourself and it shows this same code.
          </p>
          <p className="muted">
            It will read what you can read here, until it signs out (`pnpm tui logout`) or a week goes by without use.
          </p>
          <p className="device-actions">
            <button type="button" className="st-btn primary login-btn" onClick={() => answer(true)} disabled={busy}>
              Approve
            </button>
            <button type="button" className="st-btn login-btn" onClick={() => answer(false)} disabled={busy}>
              Refuse
            </button>
          </p>
        </>
      )}
      {step === 'approved' && <p>Done. Go back to your terminal: it is signed in. You can close this page.</p>}
      {step === 'denied' && <p>Refused. The terminal was not signed in.</p>}
      {problem && (
        <p className="warn login-error" role="alert">
          {problem}
        </p>
      )}
    </main>
  );
}

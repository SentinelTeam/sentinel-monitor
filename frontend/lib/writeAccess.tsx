'use client';
// The write token, for every page that changes something (Settings, Ask): kept in this browser's local storage, asked for once, and
// forgotten when the API refuses it. A stand-in for the login (next-work.md item 4). One hook holds it and the notice that says what
// happened; WriteAccessBar shows both.
import { useEffect, useState } from 'react';
import { ApiError } from './browserApi';

const TOKEN_KEY = 'sentinel.writeToken';

// Runs something that needs the token and gives back what it returns; undefined when there is no token or it failed (the notice says why).
export type WithToken = <T>(run: (token: string) => Promise<T>) => Promise<T | undefined>;

export interface WriteAccess {
  token: string | null;
  setToken: (t: string | null) => void;
  withToken: WithToken;
  notice: string;
  say: (message: string) => void;
}

export function useWriteAccess(): WriteAccess {
  const [token, setTokenState] = useState<string | null>(null);
  const [notice, say] = useState('');
  // Read after mount, so the server's page and the browser's agree.
  useEffect(() => {
    try {
      setTokenState(localStorage.getItem(TOKEN_KEY));
    } catch {}
  }, []);
  const setToken = (t: string | null) => {
    setTokenState(t);
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {}
  };
  const withToken: WithToken = async (run) => {
    if (!token) {
      say('Paste the write token first: changes need it.');
      return undefined;
    }
    try {
      return await run(token);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setToken(null);
        say('The token was not accepted. Paste it again.');
      } else {
        say(err instanceof Error ? err.message : String(err));
      }
      return undefined;
    }
  };
  return { token, setToken, withToken, notice, say };
}

export function WriteAccessBar({ access }: { access: WriteAccess }) {
  const [typed, setTyped] = useState('');
  return (
    <>
      {access.token ? (
        <p className="st-token muted">
          Changes are allowed in this browser. <button type="button" className="link" onClick={() => access.setToken(null)}>forget the token</button>
        </p>
      ) : (
        <form className="st-token" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { access.setToken(typed.trim()); setTyped(''); access.say(''); } }}>
          <label htmlFor="st-token" className="muted">To change anything, paste the write token:</label>
          <input id="st-token" type="password" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <button type="submit" className="st-btn" disabled={!typed.trim()}>Use it</button>
        </form>
      )}
      <p className="st-notice" role="status" aria-live="polite">{access.notice}</p>
    </>
  );
}

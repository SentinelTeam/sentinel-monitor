'use client';
// Settings → Twitter: the accounts we follow and the lists they are in, read from the API and changed through it. Two views of the
// same accounts: the accounts, and the lists. After every change both are read again, so what is shown is what the server has.
import { useEffect, useState } from 'react';
import { AccountsView } from './AccountsView';
import { ApiError, twitterApi } from '../lib/browserApi';
import { ListsView } from './ListsView';
import { AskView } from './AskView';
import { TweetsView } from './TweetsView';
import type { Account, List } from './twitter';

export type Say = (message: string) => void;
// Runs a change with the write token and says what happened. The function returns the message to show.
export type Change = (run: (token: string) => Promise<string>) => Promise<void>;
// Runs something that needs the write token and gives back what it returns; undefined when there is no token or it failed (the notice says why).
export type WithToken = <T>(run: (token: string) => Promise<T>) => Promise<T | undefined>;

const TOKEN_KEY = 'sentinel.writeToken';

// The token lives in this browser's local storage only (a stand-in for the login). Read after mount, so the server's page and the browser's agree.
function useToken() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    try {
      setToken(localStorage.getItem(TOKEN_KEY));
    } catch {}
  }, []);
  const save = (t: string | null) => {
    setToken(t);
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {}
  };
  return [token, save] as const;
}

export function TwitterSettings({ initialAccounts, initialLists }: { initialAccounts: Account[]; initialLists: List[] }) {
  const [accounts, setAccounts] = useState(initialAccounts);
  const [lists, setLists] = useState(initialLists);
  const [view, setView] = useState<'accounts' | 'lists' | 'tweets' | 'ask'>('accounts');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useToken();
  const [typed, setTyped] = useState('');

  async function reload() {
    const [a, l] = await Promise.all([twitterApi.accounts(), twitterApi.lists()]);
    setAccounts(a);
    setLists(l);
  }

  const withToken: WithToken = async (run) => {
    if (!token) {
      setNotice('Paste the write token first: changes need it.');
      return undefined;
    }
    try {
      return await run(token);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setToken(null);
        setNotice('The token was not accepted. Paste it again.');
      } else {
        setNotice(err instanceof Error ? err.message : String(err));
      }
      return undefined;
    }
  };

  const change: Change = async (run) => {
    setBusy(true);
    const message = await withToken(run);
    if (message !== undefined) setNotice(message);
    try {
      await reload();
    } catch (err) {
      setNotice(`Changed, but the page could not read the result: ${(err as Error).message}`);
    }
    setBusy(false);
  };

  return (
    <section aria-label="Twitter">
      <div className="head-title">
        <h2 className="st-title">Twitter</h2>
        <div className="segmented st-views" role="group" aria-label="View">
          {(['accounts', 'lists', 'tweets', 'ask'] as const).map((v) => (
            <button key={v} type="button" aria-current={view === v} className={view === v ? 'on' : undefined} onClick={() => setView(v)}>
              {v === 'accounts' ? 'Accounts' : v === 'lists' ? 'Lists' : v === 'tweets' ? 'Tweets' : 'Ask'}
            </button>
          ))}
        </div>
        <span className="info">
          <button type="button" className="info-icon" aria-label="About this section">i</button>
          <span className="info-tip" role="tooltip">
            The accounts whose tweets we collect. A new account is checked within minutes, then on a schedule that follows its lists:
            accounts in signal, whitehouse or osint every few minutes, in a topic list every few hours, in no list or only in a
            personal one at most once a day. Pausing stops the checks and keeps the tweets already stored. An account whose tweets are
            stored cannot be removed, only paused. Tweets shows what was stored, newest first, to check that an account is being collected. Ask puts a question to the tweets of a list: a model judges each tweet, then writes one answer from those that passed.
          </span>
        </span>
      </div>

      {token ? (
        <p className="st-token muted">
          Changes are allowed in this browser. <button type="button" className="link" onClick={() => setToken(null)}>forget the token</button>
        </p>
      ) : (
        <form className="st-token" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { setToken(typed.trim()); setTyped(''); setNotice(''); } }}>
          <label htmlFor="st-token" className="muted">To change anything, paste the write token:</label>
          <input id="st-token" type="password" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <button type="submit" className="st-btn" disabled={!typed.trim()}>Use it</button>
        </form>
      )}

      <p className="st-notice" role="status" aria-live="polite">{notice}</p>
      {view === 'accounts' && <AccountsView accounts={accounts} lists={lists} change={change} busy={busy} say={setNotice} />}
      {view === 'lists' && <ListsView lists={lists} change={change} busy={busy} say={setNotice} />}
      {view === 'tweets' && <TweetsView lists={lists} />}
      {view === 'ask' && <AskView lists={lists} withToken={withToken} say={setNotice} />}
    </section>
  );
}

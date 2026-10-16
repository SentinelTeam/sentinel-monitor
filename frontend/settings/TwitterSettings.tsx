'use client';
// Settings → Twitter: the accounts we follow and the lists they are in, read from the API and changed through it. Two views of the
// same accounts: the accounts, and the lists. After every change both are read again, so what is shown is what the server has.
import { useState } from 'react';
import { twitterApi } from '../lib/browserApi';
import { useWriteAccess, WriteAccessBar } from '../lib/writeAccess';
import { AccountsView } from './AccountsView';
import { ListsView } from './ListsView';
import { TweetsView } from './TweetsView';
import type { Account, List } from './twitter';

export type Say = (message: string) => void;
// Runs a change with the write token and says what happened. The function returns the message to show.
export type Change = (run: (token: string) => Promise<string>) => Promise<void>;

export function TwitterSettings({ initialAccounts, initialLists }: { initialAccounts: Account[]; initialLists: List[] }) {
  const [accounts, setAccounts] = useState(initialAccounts);
  const [lists, setLists] = useState(initialLists);
  const [view, setView] = useState<'accounts' | 'lists' | 'tweets'>('accounts');
  const [busy, setBusy] = useState(false);
  const access = useWriteAccess();

  async function reload() {
    const [a, l] = await Promise.all([twitterApi.accounts(), twitterApi.lists()]);
    setAccounts(a);
    setLists(l);
  }

  const change: Change = async (run) => {
    setBusy(true);
    const message = await access.withToken(run);
    if (message !== undefined) access.say(message);
    try {
      await reload();
    } catch (err) {
      access.say(`Changed, but the page could not read the result: ${(err as Error).message}`);
    }
    setBusy(false);
  };

  return (
    <section aria-label="Twitter">
      <div className="head-title">
        <h2 className="st-title">Twitter</h2>
        <div className="segmented st-views" role="group" aria-label="View">
          {(['accounts', 'lists', 'tweets'] as const).map((v) => (
            <button key={v} type="button" aria-current={view === v} className={view === v ? 'on' : undefined} onClick={() => setView(v)}>
              {v === 'accounts' ? 'Accounts' : v === 'lists' ? 'Lists' : 'Tweets'}
            </button>
          ))}
        </div>
        <span className="info">
          <button type="button" className="info-icon" aria-label="About this section">i</button>
          <span className="info-tip" role="tooltip">
            The accounts whose tweets we collect. A new account is checked within minutes, then on a schedule that follows its lists:
            accounts in signal, whitehouse or osint every few minutes, in a topic list every few hours, in no list or only in a
            personal one at most once a day. Pausing stops the checks and keeps the tweets already stored. An account whose tweets are
            stored cannot be removed, only paused. Tweets shows what was stored, newest first, to check that an account is being collected.
          </span>
        </span>
      </div>

      <WriteAccessBar access={access} />
      {view === 'accounts' && <AccountsView accounts={accounts} lists={lists} change={change} busy={busy} say={access.say} />}
      {view === 'lists' && <ListsView lists={lists} change={change} busy={busy} say={access.say} />}
      {view === 'tweets' && <TweetsView lists={lists} />}
    </section>
  );
}

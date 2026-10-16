'use client';
// Settings → Twitter: the accounts we follow and the lists they are in, read from the API and changed through it. Two views of the
// same accounts: the accounts, and the lists. After every change both are read again, so what is shown is what the server has.
import { useState } from 'react';
import { twitterApi } from '../lib/browserApi';
import { ChangeNotice, useChanges } from '../lib/changes';
import { AccountsView } from './AccountsView';
import { ListsView } from './ListsView';
import type { Account, List } from './twitter';

export type Say = (message: string) => void;
// Runs a change and says what happened. The function returns the message to show.
export type Change = (run: () => Promise<string>) => Promise<void>;

// canChange: the person is an administrator (AUTH_ADMIN_EMAILS). The others see the accounts and lists but their buttons are off, and the server
// refuses their changes anyway (lib/proxyPolicy.ts).
export function TwitterSettings({ initialAccounts, initialLists, canChange }: { initialAccounts: Account[]; initialLists: List[]; canChange: boolean }) {
  const [accounts, setAccounts] = useState(initialAccounts);
  const [lists, setLists] = useState(initialLists);
  const [view, setView] = useState<'accounts' | 'lists'>('accounts');
  const [busy, setBusy] = useState(false);
  const changes = useChanges();

  async function reload() {
    const [a, l] = await Promise.all([twitterApi.accounts(), twitterApi.lists()]);
    setAccounts(a);
    setLists(l);
  }

  const change: Change = async (run) => {
    setBusy(true);
    const message = await changes.run(run);
    if (message !== undefined) changes.say(message);
    try {
      await reload();
    } catch (err) {
      changes.say(`Changed, but the page could not read the result: ${(err as Error).message}`);
    }
    setBusy(false);
  };

  return (
    <section aria-label="Twitter">
      <div className="head-title">
        <h2 className="st-title">Twitter</h2>
        <div className="segmented st-views" role="group" aria-label="View">
          {(['accounts', 'lists'] as const).map((v) => (
            <button key={v} type="button" aria-current={view === v} className={view === v ? 'on' : undefined} onClick={() => setView(v)}>
              {v === 'accounts' ? 'Accounts' : 'Lists'}
            </button>
          ))}
        </div>
        <span className="info">
          <button type="button" className="info-icon" aria-label="About this section">i</button>
          <span className="info-tip" role="tooltip">
            The accounts whose tweets we collect. A new account is checked within minutes, then on a schedule that follows its lists:
            accounts in signal, whitehouse or osint every few minutes, in a topic list every few hours, in no list or only in a
            personal one at most once a day. Pausing stops the checks and keeps the tweets already stored. An account whose tweets are
            stored cannot be removed, only paused. To read what was stored, use Browse.
          </span>
        </span>
      </div>

      {!canChange && <p className="st-token muted">You can see the accounts and lists. Only an administrator can change them.</p>}
      <ChangeNotice changes={changes} />
      {view === 'accounts' ? (
        <AccountsView accounts={accounts} lists={lists} change={change} busy={busy || !canChange} say={changes.say} />
      ) : (
        <ListsView lists={lists} change={change} busy={busy || !canChange} say={changes.say} />
      )}
    </section>
  );
}

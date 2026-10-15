'use client';
// Settings → Twitter: the accounts we follow and the lists they are in. Two views of the same accounts: the accounts, and the lists.
// Runs on sample data for now: changes live in this page and are lost on reload.
import { useState } from 'react';
import { AccountsView } from './AccountsView';
import { ListsView } from './ListsView';
import type { Account } from './twitter';

export type Say = (message: string) => void;

export function TwitterSettings({ initial }: { initial: Account[] }) {
  const [accounts, setAccounts] = useState(initial);
  const [view, setView] = useState<'accounts' | 'lists'>('accounts');
  const [notice, setNotice] = useState('');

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
            personal one at most once a day. Pausing stops the checks and keeps the tweets already stored.
          </span>
        </span>
      </div>
      <p className="st-sample muted">Sample data: nothing here is saved yet.</p>
      <p className="st-notice" role="status" aria-live="polite">{notice}</p>
      {view === 'accounts' ? (
        <AccountsView accounts={accounts} setAccounts={setAccounts} say={setNotice} />
      ) : (
        <ListsView accounts={accounts} setAccounts={setAccounts} say={setNotice} />
      )}
    </section>
  );
}

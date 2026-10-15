'use client';
// The accounts: add some by pasting usernames, find one, pause or remove it.
import { useState } from 'react';
import * as f from '../lib/format';
import type { Say } from './TwitterSettings';
import { addAccounts, filterAccounts, listNameOf, listsOf, NO_LIST, parseUsernames, removeAccount, setStatus, TIER_LABEL, type Account, type AccountStatus } from './twitter';

const SHOWN = 30;

export function AccountsView({ accounts, setAccounts, say }: { accounts: Account[]; setAccounts: (a: Account[]) => void; say: Say }) {
  const [paste, setPaste] = useState('');
  const [intoList, setIntoList] = useState('');
  const [text, setText] = useState('');
  const [list, setList] = useState('');
  const [status, setStatusFilter] = useState<AccountStatus | ''>('');
  const [all, setAll] = useState(false);
  const lists = listsOf(accounts);
  const rows = filterAccounts(accounts, { text, list, status });

  function add() {
    const { valid, invalid } = parseUsernames(paste);
    const target = listNameOf(intoList);
    if (valid.length === 0) return say(invalid.length ? `Not usernames: ${invalid.join(', ')}` : 'Paste some usernames first.');
    const r = addAccounts(accounts, valid, target);
    setAccounts(r.accounts);
    setPaste('');
    say(
      [
        r.added.length && `Added ${f.plural(r.added.length, 'account')}${target ? ` to ${target}` : ''}.`,
        r.existing.length && `${f.num(r.existing.length)} already followed${target ? ' (now in the list too)' : ''}.`,
        invalid.length && `Not usernames: ${invalid.join(', ')}.`,
      ].filter(Boolean).join(' '),
    );
  }

  function remove(a: Account) {
    if (!window.confirm(`Stop following @${a.username}? Its tweets already stored stay.`)) return;
    setAccounts(removeAccount(accounts, a.username));
    say(`Removed @${a.username}.`);
  }

  function toggle(a: Account) {
    const next = a.status === 'paused' ? 'active' : a.status === 'not_found' ? 'active' : 'paused';
    setAccounts(setStatus(accounts, a.username, next));
    say(next === 'active' ? `@${a.username} is checked again.` : `@${a.username} paused: no more checks, tweets kept.`);
  }

  return (
    <>
      <div className="st-add">
        <label className="st-label" htmlFor="st-paste">Follow accounts</label>
        <textarea id="st-paste" rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'One per line, or separated by commas.\n@WhiteHouse, x.com/SecDef, VP'} />
        <div className="st-add-row">
          <input value={intoList} onChange={(e) => setIntoList(e.target.value)} list="st-lists" placeholder="put them in a list (optional)" aria-label="List to put them in" />
          <datalist id="st-lists">{lists.map((l) => <option key={l.name} value={l.name} />)}</datalist>
          <button type="button" className="st-btn primary" onClick={add} disabled={!paste.trim()}>Add</button>
        </div>
      </div>

      <div className="st-filters">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a username" aria-label="Find a username" />
        <select value={list} onChange={(e) => setList(e.target.value)} aria-label="List">
          <option value="">All lists</option>
          {lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.count})</option>)}
          <option value={NO_LIST}>{NO_LIST}</option>
        </select>
        <select value={status} onChange={(e) => setStatusFilter(e.target.value as AccountStatus | '')} aria-label="Status">
          <option value="">Any status</option>
          <option value="active">active</option>
          <option value="paused">paused</option>
          <option value="not_found">not found</option>
        </select>
        <span className="mono muted st-count">{rows.length === accounts.length ? f.plural(accounts.length, 'account') : `${f.num(rows.length)} of ${f.num(accounts.length)}`}</span>
      </div>

      <div className="st-grid st-head" aria-hidden="true">
        <span>Account</span><span>Lists</span><span>Checked</span><span>Last check (UTC)</span><span />
      </div>
      {(all ? rows : rows.slice(0, SHOWN)).map((a) => (
        <div key={a.username} className={`st-grid st-row${a.status === 'active' ? '' : ' off'}`}>
          <span className="st-name">
            <a href={`https://x.com/${a.username}`} target="_blank" rel="noreferrer">@{a.username}</a>
            {a.status !== 'active' && <span className={`st-status ${a.status}`}>{a.status === 'not_found' ? 'not found' : a.status}</span>}
          </span>
          <span className="st-lists">{a.lists.length ? a.lists.join(', ') : <span className="muted">none</span>}</span>
          <span className="muted" title={`tier ${a.tier}`}>every few {TIER_LABEL[a.tier]}</span>
          <span className="mono muted" title={a.lastError ?? undefined}>{a.lastPolledAt ? f.dayMonthTime(a.lastPolledAt) : 'not yet'}{a.lastError && <span className="warn"> ⚠</span>}</span>
          <span className="st-actions">
            <button type="button" className="link" onClick={() => toggle(a)}>{a.status === 'active' ? 'pause' : 'resume'}</button>
            <button type="button" className="link" onClick={() => remove(a)}>remove</button>
          </span>
        </div>
      ))}
      {rows.length === 0 && <div className="empty">No account matches.</div>}
      {rows.length > SHOWN && (
        <div className="fold-foot st-more">
          <button type="button" className="link accent" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show ${f.num(rows.length - SHOWN)} more`}
          </button>
        </div>
      )}
    </>
  );
}

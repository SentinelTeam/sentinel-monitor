'use client';
// The accounts: add some by pasting usernames, find one, pause or remove it. Every change goes to the API; the server answers.
import { useState } from 'react';
import * as f from '../lib/format';
import { twitterApi } from '../lib/browserApi';
import type { Change, Say } from './TwitterSettings';
import { everyLabel, filterAccounts, NO_LIST, type Account, type AccountStatus, type List } from './twitter';

const SHOWN = 30;

export function AccountsView({
  accounts,
  lists,
  change,
  busy,
  say,
}: {
  accounts: Account[];
  lists: List[];
  change: Change;
  busy: boolean;
  say: Say;
}) {
  const [paste, setPaste] = useState('');
  const [intoList, setIntoList] = useState('');
  const [text, setText] = useState('');
  const [list, setList] = useState('');
  const [status, setStatusFilter] = useState<AccountStatus | ''>('');
  const [all, setAll] = useState(false);
  const rows = filterAccounts(accounts, { text, list, status });

  const add = () =>
    change(async () => {
      const r = await twitterApi.add(paste, intoList);
      setPaste('');
      return [
        r.added.length &&
          `Added ${f.plural(r.added.length, 'account')}${intoList.trim() ? ` to ${intoList.trim()}` : ''}: checked within minutes.`,
        r.existing.length &&
          `${f.num(r.existing.length)} already followed${intoList.trim() ? ' (now in the list too)' : ''}.`,
        r.invalid.length && `Not usernames: ${r.invalid.join(', ')}.`,
      ]
        .filter(Boolean)
        .join(' ');
    });

  const remove = (a: Account) => {
    if (!window.confirm(`Stop following @${a.username}?`)) return;
    return change(async () => {
      await twitterApi.remove(a.username);
      return `Removed @${a.username}.`;
    });
  };

  const toggle = (a: Account) =>
    change(async () => {
      const next = a.status === 'active' ? 'paused' : 'active';
      await twitterApi.setStatus(a.username, next);
      return next === 'active'
        ? `@${a.username} is checked again.`
        : `@${a.username} paused: no more checks, tweets kept.`;
    });

  return (
    <>
      <div className="st-add">
        <label className="st-label" htmlFor="st-paste">
          Follow accounts
        </label>
        <textarea
          id="st-paste"
          rows={3}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder={'One per line, or separated by commas.\n@WhiteHouse, x.com/SecDef, VP'}
        />
        <div className="st-add-row">
          <input
            value={intoList}
            onChange={(e) => setIntoList(e.target.value)}
            list="st-lists"
            placeholder="put them in a list (optional)"
            aria-label="List to put them in"
          />
          <datalist id="st-lists">
            {lists.map((l) => (
              <option key={l.name} value={l.name} />
            ))}
          </datalist>
          <button type="button" className="st-btn primary" onClick={add} disabled={busy || !paste.trim()}>
            Add
          </button>
        </div>
      </div>

      <div className="st-filters">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Find a username"
          aria-label="Find a username"
        />
        <select value={list} onChange={(e) => setList(e.target.value)} aria-label="List">
          <option value="">All lists</option>
          {lists.map((l) => (
            <option key={l.name} value={l.name}>
              {l.name} ({f.num(l.count)})
            </option>
          ))}
          <option value={NO_LIST}>{NO_LIST}</option>
        </select>
        <select
          value={status}
          onChange={(e) => setStatusFilter(e.target.value as AccountStatus | '')}
          aria-label="Status"
        >
          <option value="">Any status</option>
          <option value="active">active</option>
          <option value="paused">paused</option>
          <option value="not_found">not found</option>
        </select>
        <span className="mono muted st-count">
          {rows.length === accounts.length
            ? f.plural(accounts.length, 'account')
            : `${f.num(rows.length)} of ${f.num(accounts.length)}`}
        </span>
      </div>

      <div className="st-grid st-head" aria-hidden="true">
        <span>Account</span>
        <span>Lists</span>
        <span>Checked</span>
        <span>Next check (UTC)</span>
        <span />
      </div>
      {(all ? rows : rows.slice(0, SHOWN)).map((a) => (
        <div key={a.username} className={`st-grid st-row${a.status === 'active' ? '' : ' off'}`}>
          <span className="st-name">
            <a href={`https://x.com/${a.username}`} target="_blank" rel="noreferrer">
              @{a.username}
            </a>
            {a.status !== 'active' && (
              <span className={`st-status ${a.status}`}>{a.status === 'not_found' ? 'not found' : a.status}</span>
            )}
          </span>
          <span className="st-lists">{a.lists.length ? a.lists.join(', ') : <span className="muted">none</span>}</span>
          <span className="muted">{a.status === 'active' ? everyLabel(a.intervalSeconds) : '—'}</span>
          <span className="mono muted" title={a.lastError ?? undefined}>
            {a.status === 'active' ? f.dayMonthTime(a.nextPollAt) : '—'}
            {a.lastError && <span className="warn"> ⚠</span>}
          </span>
          <span className="st-actions">
            {a.status === 'not_found' ? (
              <button
                type="button"
                className="link"
                disabled={busy}
                title={a.lastError ?? undefined}
                onClick={() => toggle(a)}
              >
                try again
              </button>
            ) : (
              <button type="button" className="link" disabled={busy} onClick={() => toggle(a)}>
                {a.status === 'active' ? 'pause' : 'resume'}
              </button>
            )}
            <button type="button" className="link" disabled={busy} onClick={() => remove(a)}>
              remove
            </button>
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

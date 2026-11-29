'use client';
// The form of an ask. Pressing Ask makes it and goes to its own page, where it can be followed.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { twitterApi } from '../lib/browserApi';
import * as f from '../lib/format';
import type { Changes } from '../lib/changes';
import type { List } from '../settings/twitter';

const DAYS = [1, 3, 7, 14, 30];

export function AskForm({ lists, changes }: { lists: List[]; changes: Changes }) {
  const router = useRouter();
  const [filter, setFilter] = useState('');
  const [summary, setSummary] = useState('');
  const [list, setList] = useState('');
  const [accounts, setAccounts] = useState('');
  const [days, setDays] = useState(7);
  const [starting, setStarting] = useState(false);

  async function start() {
    if (!list && !accounts.trim()) return changes.fail('Choose a list, or give some accounts.');
    setStarting(true);
    const made = await changes.run(() =>
      twitterApi.startAsk({ filter, summary, days, ...(list ? { list } : { usernames: accounts }) }),
    );
    if (!made) return setStarting(false);
    router.push(`/research/tweets/${made.id}`);
  }

  return (
    <div className="st-ask-form">
      <label className="st-label" htmlFor="ask-filter">
        Which tweets count?
      </label>
      <textarea
        id="ask-filter"
        rows={2}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Is this tweet about an important economic development?"
      />
      <label className="st-label" htmlFor="ask-summary">
        What should the answer say?
      </label>
      <textarea
        id="ask-summary"
        rows={2}
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        placeholder="What are the key economic events this week?"
      />
      <div className="st-add-row">
        <select value={list} onChange={(e) => setList(e.target.value)} aria-label="List">
          <option value="">Pick a list…</option>
          <optgroup label="Twitter lists">
            {lists.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name} ({f.num(l.count)})
              </option>
            ))}
          </optgroup>
        </select>
        <input
          value={accounts}
          onChange={(e) => setAccounts(e.target.value)}
          disabled={!!list}
          placeholder="or some Twitter accounts"
          aria-label="Accounts"
        />
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? 'Last day' : `Last ${d} days`}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="st-btn primary"
          onClick={start}
          disabled={starting || filter.trim().length < 5 || summary.trim().length < 5}
        >
          Ask
        </button>
      </div>
      <p className="muted st-hint">
        Every distinct tweet of the scope is judged, up to 10,000 (about 75 cents). A week of a list of a few thousand
        tweets costs 30 to 60 cents, and takes a few minutes.
      </p>
    </div>
  );
}

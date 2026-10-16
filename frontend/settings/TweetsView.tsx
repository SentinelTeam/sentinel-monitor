'use client';
// The tweets we stored, newest first: a way to see that an account, or a whole list, is being collected. Read only.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TwitterTweet } from '../../api/contract';
import * as f from '../lib/format';
import { twitterApi } from '../lib/browserApi';
import type { List } from './twitter';

const PAGE = 50;
const WINDOWS = [
  { label: 'Last hour', hours: 1 },
  { label: 'Last 24 hours', hours: 24 },
  { label: 'Last 7 days', hours: 24 * 7 },
  { label: 'Any time', hours: 0 },
] as const;

export function TweetsView({ lists }: { lists: List[] }) {
  const [list, setList] = useState('');
  const [user, setUser] = useState('');
  const [hours, setHours] = useState<number>(24);
  const [tweets, setTweets] = useState<TwitterTweet[]>([]);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState('');
  const latest = useRef(0); // a slow answer to an older search must not replace a newer one

  const load = useCallback(
    async (before?: string) => {
      const mine = ++latest.current;
      setState('loading');
      try {
        const since = hours ? new Date(Date.now() - hours * 3_600_000).toISOString() : undefined;
        // One more than shown tells whether there is an older page.
        const page = await twitterApi.tweets({ list, user: user.trim().replace(/^@/, ''), since, before, limit: PAGE + 1 });
        if (mine !== latest.current) return;
        setMore(page.length > PAGE);
        // `before` is inclusive (tweets share seconds), so the page starts with tweets we already show.
        setTweets((old) => (before ? [...old, ...page.slice(0, PAGE).filter((t) => !old.some((o) => o.id === t.id))] : page.slice(0, PAGE)));
        setState('ready');
      } catch (err) {
        if (mine !== latest.current) return;
        setError((err as Error).message);
        setState('failed');
      }
    },
    [list, user, hours],
  );

  // A new search when a filter changes; a username is waited for while it is typed.
  useEffect(() => {
    const t = setTimeout(() => void load(), user ? 400 : 0);
    return () => clearTimeout(t);
  }, [load, user]);

  return (
    <>
      <div className="st-filters">
        <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="One account" aria-label="Account" />
        <select value={list} onChange={(e) => setList(e.target.value)} aria-label="List">
          <option value="">All lists</option>
          {lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({f.num(l.count)})</option>)}
        </select>
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Period">
          {WINDOWS.map((w) => <option key={w.hours} value={w.hours}>{w.label}</option>)}
        </select>
        <button type="button" className="st-btn" onClick={() => void load()} disabled={state === 'loading'}>Refresh</button>
        <span className="mono muted st-count">{state === 'loading' && tweets.length === 0 ? 'loading…' : `${f.plural(tweets.length, 'tweet')}${more ? ' or more' : ''}`}</span>
      </div>

      {state === 'failed' && <p className="st-notice">Could not read the tweets: {error}</p>}
      {state === 'ready' && tweets.length === 0 && <div className="empty">No tweets stored for this. A new account is checked within minutes; a quiet one may have none.</div>}
      {tweets.map((t) => (
        <article key={t.id} className="st-tweet">
          <div className="st-tweet-head">
            <a href={`https://x.com/${t.account}`} target="_blank" rel="noreferrer" className="st-name">@{t.account}</a>
            {t.isRetweet && <span className="muted"> retweeted @{t.author ?? 'unknown'}</span>}
            <span className="mono muted st-tweet-time">{f.dayMonthTime(t.publishedAt)} UTC</span>
            {t.url && <a href={t.url} target="_blank" rel="noreferrer" className="muted st-tweet-link">open ↗</a>}
          </div>
          <p className="st-tweet-body">{t.body}</p>
        </article>
      ))}
      {more && (
        <div className="fold-foot st-more">
          <button type="button" className="link accent" disabled={state === 'loading'} onClick={() => void load(tweets[tweets.length - 1]!.publishedAt)}>
            Show older
          </button>
        </div>
      )}
    </>
  );
}

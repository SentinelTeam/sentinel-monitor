'use client';
// The filters and the list of Browse. Read only: nothing here changes anything, so it needs no token.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowseItem } from '../../api/schemas';
import { itemsApi } from '../lib/browserApi';
import * as f from '../lib/format';
import { KIND_CLASS } from '../reader/kinds';
import type { List } from '../settings/twitter';
import { addPage, excerpt, filtersHref, KIND_LABEL, KIND_OPTIONS, PERIODS, type Filters } from './browse';

const PAGE = 50;

export function BrowseView({ lists, initial }: { lists: List[]; initial: Filters }) {
  const [kind, setKind] = useState(initial.kind);
  const [source, setSource] = useState(initial.source);
  const [q, setQ] = useState(initial.q);
  const [list, setList] = useState(initial.list);
  const [hours, setHours] = useState<number>(initial.hours);
  const [items, setItems] = useState<BrowseItem[]>([]);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState('');
  const latest = useRef(0); // a slow answer to an older search must not replace a newer one

  const load = useCallback(
    async (before?: string) => {
      const mine = ++latest.current;
      setState('loading');
      try {
        const since = new Date(Date.now() - hours * 3_600_000).toISOString();
        // One more than shown tells whether there is an older page.
        const page = await itemsApi.items({
          kind,
          source: source.trim(),
          q: q.trim().length >= 2 ? q.trim() : undefined,
          list: kind === 'tweet' ? list : undefined,
          since,
          before,
          limit: PAGE + 1,
        });
        if (mine !== latest.current) return;
        setMore(page.length > PAGE);
        // `before` is inclusive (items share seconds), so an older page starts with an item we already show.
        setItems((old) => (before ? addPage(old, page.slice(0, PAGE)) : page.slice(0, PAGE)));
        setState('ready');
      } catch (err) {
        if (mine !== latest.current) return;
        setError((err as Error).message);
        setState('failed');
      }
    },
    [kind, source, q, list, hours],
  );

  // The address follows the filters (replaced, not added, so that the back button does not step through every key typed).
  useEffect(() => {
    window.history.replaceState(null, '', filtersHref({ kind, source, q, list, hours }));
  }, [kind, source, q, list, hours]);

  // A new search when a filter changes; what is typed is waited for.
  const typed = source !== '' || q !== '';
  useEffect(() => {
    const t = setTimeout(() => void load(), typed ? 400 : 0);
    return () => clearTimeout(t);
  }, [load, typed]);

  return (
    <>
      <div className="st-filters">
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            if (e.target.value !== 'tweet') setList('');
          }}
          aria-label="Kind"
        >
          {KIND_OPTIONS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
        <input
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="Source: feed, subreddit, account, board"
          aria-label="Source"
          className="br-source"
        />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the words" aria-label="Search" />
        {kind === 'tweet' && (
          <select value={list} onChange={(e) => setList(e.target.value)} aria-label="List">
            <option value="">All lists</option>
            {lists.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name} ({f.num(l.count)})
              </option>
            ))}
          </select>
        )}
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Period">
          {PERIODS.map((p) => (
            <option key={p.hours} value={p.hours}>
              {p.label}
            </option>
          ))}
        </select>
        <button type="button" className="st-btn" onClick={() => void load()} disabled={state === 'loading'}>
          Refresh
        </button>
        <span className="mono muted st-count">
          {state === 'loading' && items.length === 0
            ? 'loading…'
            : `${f.plural(items.length, 'item')}${more ? ' or more' : ''}`}
        </span>
      </div>

      {state === 'failed' && <p className="st-notice err">Could not read the items: {error}</p>}
      {state === 'ready' && items.length === 0 && (
        <div className="empty">Nothing stored matches this in the period.</div>
      )}
      {items.map((i) => (
        <article key={i.key} className={`br-item kind-${KIND_CLASS[i.kind]}`}>
          <div className="br-head">
            <span className="br-kind">{KIND_LABEL[i.kind]}</span>
            <span className="br-source">{i.source}</span>
            {i.context && i.kind !== 'reddit_comment' && i.kind !== 'chan_post' && i.kind !== 'forum_comment' && (
              <span className="muted">{i.context}</span>
            )}
            <span className="mono muted br-time">{f.dayMonthTime(i.publishedAt)} UTC</span>
            {i.url && (
              <a href={i.url} target="_blank" rel="noreferrer" className="muted br-open">
                open ↗
              </a>
            )}
          </div>
          {i.context && (i.kind === 'reddit_comment' || i.kind === 'chan_post' || i.kind === 'forum_comment') && (
            <p className="br-context muted">on: {excerpt(i.context, 140)}</p>
          )}
          {i.title && <p className="br-title">{i.title}</p>}
          {i.body && <p className="br-body">{excerpt(i.body)}</p>}
        </article>
      ))}
      {more && (
        <div className="fold-foot st-more">
          <button
            type="button"
            className="link accent"
            disabled={state === 'loading'}
            onClick={() => void load(items[items.length - 1]!.publishedAt)}
          >
            Show older
          </button>
        </div>
      )}
    </>
  );
}

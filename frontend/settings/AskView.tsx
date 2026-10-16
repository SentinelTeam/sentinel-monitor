'use client';
// Ask: put a question to the tweets of a list. A model judges every tweet of the last days against the filter question, then writes one
// answer from those that passed. The work is done by a worker (analyze/steps/ask.ts); this page makes the ask and reads its progress.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { TwitterAsk, TwitterAskSummary } from '../../api/contract';
import * as f from '../lib/format';
import { blocksOf, citationNumbers, isLive, partsOf, STATUS_TEXT } from './ask';
import { twitterApi } from '../lib/browserApi';
import type { Say, WithToken } from './TwitterSettings';
import type { List } from './twitter';

const DAYS = [1, 3, 7, 14, 30];

export function AskView({ lists, withToken, say }: { lists: List[]; withToken: WithToken; say: Say }) {
  const [filter, setFilter] = useState('');
  const [summary, setSummary] = useState('');
  const [list, setList] = useState('');
  const [accounts, setAccounts] = useState('');
  const [days, setDays] = useState(7);
  const [starting, setStarting] = useState(false);
  const [past, setPast] = useState<TwitterAskSummary[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [open, setOpen] = useState<TwitterAsk | null>(null);
  const latest = useRef(0);

  const loadPast = useCallback(async () => {
    try {
      setPast(await twitterApi.asks());
    } catch (err) {
      say(`Could not read the asks: ${(err as Error).message}`);
    }
  }, [say]);
  useEffect(() => void loadPast(), [loadPast]);

  // The ask that is open is read again every two seconds while it runs.
  useEffect(() => {
    if (openId === null) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const mine = ++latest.current;
    async function tick() {
      try {
        const got = await twitterApi.ask(openId!);
        if (stop || mine !== latest.current) return;
        setOpen(got);
        if (isLive(got.status)) timer = setTimeout(tick, 2000);
        else void loadPast();
      } catch (err) {
        if (!stop) {
          say(`Could not read the ask: ${(err as Error).message}`);
          timer = setTimeout(tick, 5000);
        }
      }
    }
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [openId, loadPast, say]);

  async function start() {
    if (!list && !accounts.trim()) return say('Choose a list, or give some accounts.');
    setStarting(true);
    const made = await withToken((token) => twitterApi.startAsk(token, { filter, summary, days, ...(list ? { list } : { usernames: accounts }) }));
    setStarting(false);
    if (!made) return;
    say(`Started: ${f.plural(made.total, 'tweet')} to judge, about $${made.estimateUsd.toFixed(2)}. It takes a few minutes.`);
    setOpen(null);
    setOpenId(made.id);
    void loadPast();
  }

  async function cancel(id: number) {
    const done = await withToken((token) => twitterApi.cancelAsk(token, id));
    if (done !== undefined) {
      say(`Ask ${id} cancelled.`);
      setOpen(await twitterApi.ask(id));
      void loadPast();
    }
  }

  return (
    <>
      <div className="st-ask-form">
        <label className="st-label" htmlFor="ask-filter">Which tweets count?</label>
        <textarea id="ask-filter" rows={2} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Is this tweet about an important economic development?" />
        <label className="st-label" htmlFor="ask-summary">What should the answer say?</label>
        <textarea id="ask-summary" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What are the key economic events this week?" />
        <div className="st-add-row">
          <select value={list} onChange={(e) => setList(e.target.value)} aria-label="List">
            <option value="">A list…</option>
            {lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({f.num(l.count)})</option>)}
          </select>
          <input value={accounts} onChange={(e) => setAccounts(e.target.value)} disabled={!!list} placeholder="or some accounts" aria-label="Accounts" />
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            {DAYS.map((d) => <option key={d} value={d}>{d === 1 ? 'Last day' : `Last ${d} days`}</option>)}
          </select>
          <button type="button" className="st-btn primary" onClick={start} disabled={starting || filter.trim().length < 5 || summary.trim().length < 5}>Ask</button>
        </div>
        <p className="muted st-hint">Every distinct tweet of the scope is judged, up to 10,000 (about 75 cents). A week of a list of a few thousand tweets costs 30 to 60 cents.</p>
      </div>

      {open && <Detail ask={open} onCancel={() => cancel(open.id)} />}

      {past.length > 0 && (
        <>
          <h3 className="st-sub">Earlier asks</h3>
          {past.map((a) => (
            <button key={a.id} type="button" className={`st-ask-row${a.id === openId ? ' on' : ''}`} onClick={() => setOpenId(a.id)}>
              <span className="mono muted">#{a.id}</span>
              <span className="st-ask-q">{a.filterQuestion}</span>
              <span className="muted">{a.list ?? a.usernames.join(', ')}</span>
              <span className={`st-status ${a.status}`}>{STATUS_TEXT[a.status]}{isLive(a.status) && a.total ? ` ${f.num(a.processed)}/${f.num(a.total)}` : ''}</span>
              <span className="mono muted">{f.dayMonthTime(a.createdAt)}</span>
            </button>
          ))}
        </>
      )}
    </>
  );
}

function Detail({ ask, onCancel }: { ask: TwitterAsk; onCancel: () => void }) {
  const pct = ask.total ? Math.round((ask.processed / ask.total) * 100) : 0;
  return (
    <section className="st-ask-detail" aria-label={`Ask ${ask.id}`}>
      <p className="st-ask-meta muted">
        #{ask.id} · {ask.list ?? ask.usernames.join(', ')} · {f.dayMonth(ask.windowStart)} to {f.dayMonth(ask.windowEnd)} · {f.plural(ask.total, 'tweet')} · ${ask.costUsd.toFixed(3)} spent of about ${ask.estimateUsd.toFixed(2)}
      </p>
      <p><b>Filter:</b> {ask.filterQuestion}</p>
      <p><b>Answer wanted:</b> {ask.summaryQuestion}</p>

      {isLive(ask.status) && (
        <div className="st-progress">
          <div className="st-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></div>
          <span className="mono">{STATUS_TEXT[ask.status]}: {f.num(ask.processed)} of {f.num(ask.total)} judged, {f.num(ask.passed)} passed</span>
          <button type="button" className="link" onClick={onCancel}>cancel</button>
        </div>
      )}
      {ask.status === 'failed' && <p className="warn">It failed: {ask.error ?? 'no reason was kept'}. Judged so far: {f.num(ask.processed)} of {f.num(ask.total)}.</p>}
      {ask.status === 'cancelled' && <p className="muted">Cancelled after {f.num(ask.processed)} of {f.num(ask.total)} tweets.</p>}

      {ask.result && <Answer ask={ask} />}

      {ask.matches.length > 0 && (
        <>
          <h3 className="st-sub">{ask.status === 'done' ? `Tweets that passed (${f.num(ask.passed)}${ask.passed > ask.matches.length ? `, the newest ${ask.matches.length} shown` : ''})` : `Passed so far (${f.num(ask.passed)})`}</h3>
          {ask.matches.map((m) => (
            <article key={m.key} id={`m-${ask.id}-${m.key}`} className="st-tweet">
              <div className="st-tweet-head">
                <a href={`https://x.com/${m.account}`} target="_blank" rel="noreferrer" className="st-name">@{m.account}</a>
                <span className="mono muted st-tweet-time">{f.dayMonthTime(m.publishedAt)} UTC</span>
                {m.url && <a href={m.url} target="_blank" rel="noreferrer" className="muted st-tweet-link">open ↗</a>}
              </div>
              <p className="st-tweet-body">{m.body}</p>
              {m.reason && <p className="muted st-hint">Passed because: {m.reason}</p>}
            </article>
          ))}
        </>
      )}
    </section>
  );
}

function Answer({ ask }: { ask: TwitterAsk }) {
  const result = ask.result!;
  const numbers = citationNumbers(result.summary);
  const source = new Map(result.sources.map((s) => [s.key, s]));
  const inline = (line: string): ReactNode[] =>
    partsOf(line).map((p, i) => {
      if ('text' in p) return p.text;
      const s = source.get(p.cite);
      const n = numbers.get(p.cite);
      return s?.url ? <a key={i} href={s.url} target="_blank" rel="noreferrer" className="st-cite" title={`@${s.account}: ${s.text.slice(0, 160)}`}>[{n}]</a> : <span key={i} className="st-cite">[{n}]</span>;
    });
  return (
    <div className="st-answer">
      <h3 className="st-sub">Answer</h3>
      {blocksOf(result.summary).map((b, i) =>
        b.kind === 'ul' ? <ul key={i}>{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul> : <p key={i}>{inline(b.lines[0]!)}</p>,
      )}
      <p className="muted st-hint">
        Written from {result.used === result.passed ? `all ${f.num(result.passed)} tweets that passed` : `the newest ${f.num(result.used)} of the ${f.num(result.passed)} tweets that passed`}. A model wrote it: follow the numbers to the tweets.
      </p>
    </div>
  );
}

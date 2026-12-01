'use client';
// One ask: read again every two seconds while it runs, with a progress bar and a cancel; when done, the answer with numbered links to the
// tweets it cites, and the tweets that passed.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TwitterAsk } from '../../api/schemas';
import { twitterApi } from '../lib/browserApi';
import * as f from '../lib/format';
import { ChangeNotice, useChanges } from '../lib/changes';
import { blocksOf, citationNumbers, isLive, partsOf, STATUS_TEXT } from './ask';

export function AskDetail({ initial }: { initial: TwitterAsk }) {
  const [ask, setAsk] = useState(initial);
  const changes = useChanges();
  const { say, fail } = changes;
  const latest = useRef(0);

  useEffect(() => {
    if (!isLive(ask.status)) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const mine = ++latest.current;
    async function tick() {
      try {
        const got = await twitterApi.ask(initial.id);
        if (stop || mine !== latest.current) return;
        setAsk(got);
        if (isLive(got.status)) timer = setTimeout(tick, 2000);
      } catch (err) {
        if (!stop) {
          fail(`Could not read the ask: ${(err as Error).message}`);
          timer = setTimeout(tick, 5000);
        }
      }
    }
    timer = setTimeout(tick, 2000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // Starts when the ask is live and stops when it is not; its own updates must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.id, isLive(ask.status), fail]);

  async function cancel() {
    const done = await changes.run(() => twitterApi.cancelAsk(ask.id));
    if (done !== undefined) {
      say(`Ask ${ask.id} cancelled.`);
      setAsk(await twitterApi.ask(ask.id));
    }
  }

  const pct = ask.total ? Math.round((ask.processed / ask.total) * 100) : 0;
  return (
    <section className="st-ask-detail" aria-label={`Ask ${ask.id}`}>
      <ChangeNotice changes={changes} />
      <p className="st-ask-meta muted">
        {ask.list ?? ask.usernames.join(', ')} · {f.dayMonth(ask.windowStart)} to {f.dayMonth(ask.windowEnd)} ·{' '}
        {f.plural(ask.total, 'tweet')} · ${ask.costUsd.toFixed(3)} spent of about ${ask.estimateUsd.toFixed(2)}
      </p>
      <p>
        <b>Filter:</b> {ask.filterQuestion}
      </p>
      <p>
        <b>Answer wanted:</b> {ask.summaryQuestion}
      </p>

      {isLive(ask.status) && (
        <div className="st-progress">
          <div className="st-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <span className="mono">
            {STATUS_TEXT[ask.status]}: {f.num(ask.processed)} of {f.num(ask.total)} judged, {f.num(ask.passed)} passed
          </span>
          <button type="button" className="link" onClick={cancel}>
            cancel
          </button>
        </div>
      )}
      {ask.status === 'failed' && (
        <p className="warn">
          It failed: {ask.error ?? 'no reason was kept'}. Judged so far: {f.num(ask.processed)} of {f.num(ask.total)}.
        </p>
      )}
      {ask.status === 'cancelled' && (
        <p className="muted">
          Cancelled after {f.num(ask.processed)} of {f.num(ask.total)} tweets.
        </p>
      )}

      {ask.result && <Answer ask={ask} />}

      {ask.matches.length > 0 && (
        <>
          <h3 className="st-sub">
            {ask.status === 'done'
              ? `Tweets that passed (${f.num(ask.passed)}${ask.passed > ask.matches.length ? `, the newest ${ask.matches.length} shown` : ''})`
              : `Passed so far (${f.num(ask.passed)})`}
          </h3>
          {ask.matches.map((m) => (
            <article key={m.key} id={`m-${m.key}`} className="st-tweet">
              <div className="st-tweet-head">
                <a href={`https://x.com/${m.account}`} target="_blank" rel="noreferrer" className="st-name">
                  @{m.account}
                </a>
                <span className="mono muted st-tweet-time">{f.dayMonthTime(m.publishedAt)} UTC</span>
                {m.url && (
                  <a href={m.url} target="_blank" rel="noreferrer" className="muted st-tweet-link">
                    open ↗
                  </a>
                )}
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
      return s?.url ? (
        <a
          key={i}
          href={s.url}
          target="_blank"
          rel="noreferrer"
          className="st-cite"
          title={`@${s.account}: ${s.text.slice(0, 160)}`}
        >
          [{n}]
        </a>
      ) : (
        <span key={i} className="st-cite">
          [{n}]
        </span>
      );
    });
  return (
    <div className="st-answer">
      <h3 className="st-sub">Answer</h3>
      {blocksOf(result.summary).map((b, i) =>
        b.kind === 'ul' ? (
          <ul key={i}>
            {b.lines.map((l, j) => (
              <li key={j}>{inline(l)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{inline(b.lines[0]!)}</p>
        ),
      )}
      <p className="muted st-hint">
        Written from{' '}
        {result.used === result.passed
          ? `all ${f.num(result.passed)} tweets that passed`
          : `the newest ${f.num(result.used)} of the ${f.num(result.passed)} tweets that passed`}
        . A model wrote it: follow the numbers to the tweets.
      </p>
    </div>
  );
}

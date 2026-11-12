'use client';
// One lookup: read again every two seconds while it runs; when done, the answer with numbered links to the items it cites, and every item
// the search found, so the analyst can see what the model was given and what it was not.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Lookup, LookupItem } from '../../api/contract';
import { lookupApi } from '../lib/browserApi';
import * as f from '../lib/format';
import { ChangeNotice, useChanges } from '../lib/changes';
import { citeNumbers, citeParts, isLookupLive, KIND_LABEL, LOOKUP_STATUS_TEXT, lookupBlocks } from './lookup';

export function LookupDetail({ initial }: { initial: Lookup }) {
  const [lookup, setLookup] = useState(initial);
  const changes = useChanges();
  const { say } = changes;
  const latest = useRef(0);

  useEffect(() => {
    if (!isLookupLive(lookup.status)) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const mine = ++latest.current;
    async function tick() {
      try {
        const got = await lookupApi.lookup(initial.id);
        if (stop || mine !== latest.current) return;
        setLookup(got);
        if (isLookupLive(got.status)) timer = setTimeout(tick, 2000);
      } catch (err) {
        if (!stop) {
          say(`Could not read the lookup: ${(err as Error).message}`);
          timer = setTimeout(tick, 5000);
        }
      }
    }
    timer = setTimeout(tick, 2000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // Starts when the lookup is live and stops when it is not; its own updates must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.id, isLookupLive(lookup.status), say]);

  async function cancel() {
    const done = await changes.run(() => lookupApi.cancel(lookup.id));
    if (done !== undefined) {
      say(`Lookup ${lookup.id} cancelled.`);
      setLookup(await lookupApi.lookup(lookup.id));
    }
  }

  const items = lookup.result?.items ?? [];
  const numbers = lookup.result ? citeNumbers(lookup.result.summary) : new Map<string, number>();
  return (
    <section className="st-ask-detail" aria-label={`Lookup ${lookup.id}`}>
      <ChangeNotice changes={changes} />
      <p className="st-ask-meta muted">
        Last {f.plural(lookup.days, 'day')} · {f.dayMonthTime(lookup.createdAt)} UTC · ${lookup.costUsd.toFixed(3)}{' '}
        spent
      </p>
      <p>{lookup.description}</p>

      {isLookupLive(lookup.status) && (
        <div className="st-progress">
          <span className="mono">{LOOKUP_STATUS_TEXT[lookup.status]}…</span>
          <button type="button" className="link" onClick={cancel}>
            cancel
          </button>
        </div>
      )}
      {lookup.status === 'failed' && <p className="warn">It failed: {lookup.error ?? 'no reason was kept'}.</p>}
      {lookup.status === 'cancelled' && <p className="muted">Cancelled.</p>}

      {lookup.result && <Answer summary={lookup.result.summary} items={items} />}

      {items.length > 0 && (
        <>
          <h3 className="st-sub">
            What was found ({f.num(items.length)} {items.length === 1 ? 'item' : 'items'}, newest first)
          </h3>
          <p className="muted st-hint">
            The model read all of these and cites the marked ones. Open one to read the original; the text here is the
            summary a model wrote earlier.
          </p>
          {items.map((i) => (
            <Found key={i.key} item={i} number={numbers.get(i.key)} />
          ))}
        </>
      )}
    </section>
  );
}

function Answer({ summary, items }: { summary: string; items: LookupItem[] }) {
  const numbers = citeNumbers(summary);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const inline = (line: string): ReactNode[] =>
    citeParts(line).map((p, i) => {
      if ('text' in p) return p.text;
      const item = byKey.get(p.cite);
      const n = numbers.get(p.cite);
      return (
        <a
          key={i}
          href={`#m-${p.cite}`}
          className="st-cite"
          title={item ? `${item.source}: ${item.summary.slice(0, 160)}` : undefined}
        >
          [{n}]
        </a>
      );
    });
  return (
    <div className="st-answer">
      <h3 className="st-sub">Answer</h3>
      {lookupBlocks(summary).map((b, i) =>
        b.kind === 'h' ? (
          <h4 key={i}>{b.lines[0]}</h4>
        ) : b.kind === 'ul' ? (
          <ul key={i}>
            {b.lines.map((l, j) => (
              <li key={j}>{inline(l)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{inline(b.lines[0]!)}</p>
        ),
      )}
      <p className="muted st-hint">A model wrote this from the items below: follow the numbers to check it.</p>
    </div>
  );
}

function Found({ item, number }: { item: LookupItem; number: number | undefined }) {
  return (
    <article id={`m-${item.key}`} className={`st-found${item.cited ? ' cited' : ''}`}>
      <div className="st-found-head">
        {number !== undefined && <span className="st-cite">[{number}]</span>}
        <b>{item.source}</b>
        <span className="muted">{KIND_LABEL[item.kind] ?? item.kind}</span>
        {item.lang && item.lang !== 'en' && <span className="muted">{item.lang}</span>}
        <span className="mono muted st-tweet-time">{f.dayMonthTime(item.publishedAt)} UTC</span>
        {item.similarity !== null && (
          <span className="mono muted" title="How close it is to your description, 1 is the same">
            {item.similarity.toFixed(2)}
          </span>
        )}
        {item.copies > 1 && (
          <span className="muted" title="The same headline came from other outlets: shown once">
            +{item.copies - 1} copies
          </span>
        )}
        {item.url && (
          <a href={item.url} target="_blank" rel="noreferrer" className="muted st-tweet-link">
            open ↗
          </a>
        )}
        {item.discussionUrl && (
          <a href={item.discussionUrl} target="_blank" rel="noreferrer" className="muted st-tweet-link">
            discussion ↗
          </a>
        )}
      </div>
      {item.title && <p className="st-found-title">{item.title}</p>}
      <p className="st-found-body">{item.summary}</p>
    </article>
  );
}

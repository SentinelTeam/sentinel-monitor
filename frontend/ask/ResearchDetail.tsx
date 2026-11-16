'use client';
// One research run: read again every two seconds while it runs, so the plan, each search and the money spent appear as they happen; when done,
// the report with numbered links to the sources it cites (our items, web pages, and what people wrote in discussions, which nobody reviewed), and
// everything else the run was shown.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Research, ResearchStep } from '../../api/contract';
import { researchApi } from '../lib/browserApi';
import * as f from '../lib/format';
import { ChangeNotice, useChanges } from '../lib/changes';
import { citeNumbers, citeParts, isLookupLive, lookupBlocks } from './lookup';
import { Found } from './LookupDetail';
import { SessionWaiting } from './SessionWaiting';
import {
  detailLines,
  foundText,
  modelLine,
  RESEARCH_STATUS_TEXT,
  spentSoFar,
  TOOL_LABEL,
  traceBlocks,
  type ModelCall,
  type ToolCallView,
} from './research';

type Web = NonNullable<Research['report']>['web'][number];
type Talk = NonNullable<NonNullable<Research['report']>['talk']>[number];
type ItemOf = NonNullable<Research['report']>['items'][number];
type Used = { key: string; item?: ItemOf; page?: Web; talk?: Talk };

export function ResearchDetail({ initial }: { initial: Research }) {
  const [run, setRun] = useState(initial);
  const changes = useChanges();
  const { say } = changes;
  const latest = useRef(0);
  const live = isLookupLive(run.status);
  const waiting = run.status === 'waiting';
  const poll = live || waiting; // a waiting session is read again too, slowly: someone else may act on it, and the worker takes it when told to go on

  useEffect(() => {
    if (!poll) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const mine = ++latest.current;
    async function tick() {
      try {
        const got = await researchApi.run(initial.id);
        if (stop || mine !== latest.current) return;
        setRun(got);
        if (isLookupLive(got.status)) timer = setTimeout(tick, 2000);
        else if (got.status === 'waiting') timer = setTimeout(tick, 8000);
      } catch (err) {
        if (!stop) {
          say(`Could not read the run: ${(err as Error).message}`);
          timer = setTimeout(tick, 5000);
        }
      }
    }
    timer = setTimeout(tick, waiting ? 8000 : 2000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [initial.id, poll, waiting, say]);

  async function cancel() {
    const done = await changes.run(() => researchApi.cancel(run.id));
    if (done !== undefined) {
      say(`Research ${run.id} cancelled.`);
      setRun(await researchApi.run(run.id));
    }
  }

  const spent = spentSoFar(run.steps, run.costUsd);
  const report = run.report;
  const numbers = report ? citeNumbers(report.text) : new Map<string, number>();
  // The sources the report cites, items and web pages together, in the order the report numbers them.
  const talk = report?.talk ?? []; // runs made before discussions existed have none
  const used: Used[] = report
    ? [
        ...report.items.filter((i) => i.cited).map((item): Used => ({ key: item.key, item })),
        ...report.web.filter((w) => w.cited).map((page): Used => ({ key: page.key, page })),
        ...talk.filter((t) => t.cited).map((t): Used => ({ key: t.key, talk: t })),
      ].sort((a, b) => (numbers.get(a.key) ?? 0) - (numbers.get(b.key) ?? 0))
    : [];
  const otherItems = report ? report.items.filter((i) => !i.cited) : [];
  const otherWeb = report ? report.web.filter((w) => !w.cited) : [];
  const otherTalk = talk.filter((t) => !t.cited);

  return (
    <section className="st-ask-detail st-wide" aria-label={`Research ${run.id}`}>
      <ChangeNotice changes={changes} />
      <p className="st-ask-meta muted">
        Last {f.plural(run.days, 'day')} · {f.dayMonthTime(run.createdAt)} UTC
        {run.createdByName && ` · asked by ${run.createdByName}`}
      </p>
      <p className={run.mode === 'supervised' ? 'st-question' : undefined}>{run.question}</p>

      {run.mode === 'supervised' ? (
        <div className="st-modeline">
          <span
            className={`st-pill ${run.status === 'done' ? 'done' : run.status === 'failed' ? 'failed' : 'supervised'}`}
          >
            {run.status === 'done' ? 'Done' : run.status === 'failed' ? 'Failed' : 'Supervised'}
          </span>
          <span>
            {run.status === 'waiting'
              ? `Round ${run.round} done · waiting for you`
              : run.status === 'working'
                ? `Round ${run.round + 1} · the agent is working`
                : RESEARCH_STATUS_TEXT[run.status]}
          </span>
          <span className="mono muted st-spent">
            ${spent.toFixed(3)} of ${run.capUsd.toFixed(2)}
          </span>
        </div>
      ) : (
        <Meter spent={spent} cap={run.capUsd} />
      )}
      {live && (
        <div className="st-progress">
          <span className="mono">{RESEARCH_STATUS_TEXT[run.status]}…</span>
          <button type="button" className="link" onClick={cancel}>
            cancel
          </button>
          {run.mode === 'supervised' && (
            <span className="muted st-hint">The session stops after this round and waits for you.</span>
          )}
        </div>
      )}
      {waiting && run.session && (
        <>
          <SessionWaiting run={run} session={run.session} changes={changes} onChange={setRun} />
          <p className="st-hint">
            <button type="button" className="link" onClick={cancel}>
              cancel this session
            </button>
          </p>
        </>
      )}
      {run.status === 'failed' && <p className="warn">It failed: {run.error ?? 'no reason was kept'}.</p>}
      {run.status === 'cancelled' && <p className="muted">Cancelled. What was spent stays spent.</p>}

      <Trace steps={run.steps} open={live || !report} />

      {report && (
        <>
          {run.partial && (
            <p className="warn">
              This report is partial: the run reached its limit before it had searched everything it planned, so it says
              what is missing.
            </p>
          )}
          <Answer text={report.text} items={report.items} web={report.web} talk={talk} />
          {report.removed > 0 && (
            <p className="muted st-hint">
              {f.plural(report.removed, 'citation')} the model wrote for sources it never retrieved{' '}
              {report.removed === 1 ? 'was' : 'were'} taken out.
            </p>
          )}

          {!!report.misplaced && (
            <p className="muted st-hint">
              {f.plural(report.misplaced, 'mark')} for what people wrote stood outside the section for it and{' '}
              {report.misplaced === 1 ? 'was' : 'were'} taken out: discussions are never reviewed, so they are not
              sources for the answer.
            </p>
          )}

          {used.length > 0 && (
            <>
              <h3 className="st-sub">Used in the report</h3>
              <p className="muted st-hint">
                Open one to read the original. Our items are summaries a model wrote earlier; a web page is shown only
                as the short description the search gave; a discussion is what a person wrote, as written, and was never
                reviewed.
              </p>
              {used.map((u) =>
                u.item ? (
                  <Found key={u.key} item={u.item} number={numbers.get(u.key)} />
                ) : u.talk ? (
                  <TalkPost key={u.key} post={u.talk} number={numbers.get(u.key)} />
                ) : (
                  <WebPage key={u.key} page={u.page!} number={numbers.get(u.key)} />
                ),
              )}
            </>
          )}
          {(otherItems.length > 0 || otherWeb.length > 0 || otherTalk.length > 0) && (
            <details className="st-more" open={used.length === 0}>
              <summary className="st-sub">
                Also shown to the model ({f.num(otherItems.length)} of our items, {f.num(otherWeb.length)} web pages,{' '}
                {f.num(otherTalk.length)} discussion posts)
              </summary>
              <p className="muted st-hint">
                The model read these and did not cite them. Look here if you think something is missing.
              </p>
              {otherItems.map((i) => (
                <Found key={i.key} item={i} number={undefined} />
              ))}
              {otherWeb.map((w) => (
                <WebPage key={w.key} page={w} number={undefined} />
              ))}
              {otherTalk.map((t) => (
                <TalkPost key={t.key} post={t} number={undefined} />
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}

// The money spent against the most the run may spend.
function Meter({ spent, cap }: { spent: number; cap: number }) {
  const share = cap > 0 ? Math.min(1, spent / cap) : 0;
  return (
    <div className="st-meter-row">
      <div
        className="st-meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={cap}
        aria-valuenow={spent}
        aria-label="Money spent"
      >
        <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
      </div>
      <span className="mono muted">
        ${spent.toFixed(3)} of ${cap.toFixed(2)}
      </span>
    </div>
  );
}

// What the run did, in order: the plan, each search with the tools it called and what it found, and notes about the budget. "Show internals"
// adds what happened inside: each model turn (time, tokens, cost) and each tool call stage by stage (the vector search, the word search, the merge).
function Trace({ steps, open }: { steps: ResearchStep[]; open: boolean }) {
  const [internals, setInternals] = useState(false);
  const blocks = traceBlocks(steps);
  if (!blocks.length) return null;
  const searches = blocks.filter((b) => b.type === 'search').length;
  return (
    <details className="st-more st-trace" open={open}>
      <summary className="st-sub">How it searched ({f.plural(searches, 'search', 'searches')})</summary>
      <label className="st-internals-switch">
        <input type="checkbox" checked={internals} onChange={(e) => setInternals(e.target.checked)} />
        Show internals
      </label>
      {blocks.map((b, i) =>
        b.type === 'plan' ? (
          <div key={i} className="st-trace-plan">
            <span className="st-plan-label">Main model · plan</span>
            <p>{b.text}</p>
          </div>
        ) : b.type === 'note' ? (
          <p key={i} className="muted st-hint">
            {b.text}
          </p>
        ) : b.type === 'model' ? (
          internals && <ModelLine key={i} call={b.call} />
        ) : (
          <div key={i} className="st-trace-search">
            <p>
              <b>Search {b.id}</b> · {b.question}
            </p>
            {internals && b.models.map((m, j) => <ModelLine key={`m${j}`} call={m} />)}
            {b.tools.map((t, j) => (
              <div key={j}>
                <p className="mono muted st-trace-tool">
                  {TOOL_LABEL[t.name] ?? t.name}: “{t.query}” → {foundText(t.name, t.found)}
                  {internals && t.ms !== undefined && ` (${t.ms} ms)`}
                </p>
                {internals && <ToolInternals tool={t} />}
              </div>
            ))}
            {b.findings === null ? (
              <p className="muted st-hint">still searching…</p>
            ) : (
              <details>
                <summary className="muted">what it found</summary>
                <p className="st-trace-findings">{b.findings}</p>
              </details>
            )}
          </div>
        ),
      )}
    </details>
  );
}

// One model turn: who, which model, how long, the tokens, the cost, how many tools it asked for.
function ModelLine({ call }: { call: ModelCall }) {
  return <p className="mono st-internals st-model-line">{modelLine(call)}</p>;
}

// What happened inside one tool call: a line per stage, and the items it returned with how each was found.
function ToolInternals({ tool }: { tool: ToolCallView }) {
  if (!tool.detail) {
    return <p className="mono muted st-internals">no details were recorded for this call</p>;
  }
  const d = tool.detail;
  return (
    <div className="st-internals">
      {detailLines(d).map((line, i) => (
        <p key={i} className="mono">
          {line}
        </p>
      ))}
      {d.kind === 'items' && d.items.length > 0 && (
        <table className="mono st-internals-items">
          <tbody>
            {d.items.map((item) => (
              <tr key={item.key}>
                <td>{item.key}</td>
                <td>found {item.via === 'both' ? 'by meaning and words' : `by ${item.via}`}</td>
                <td>{item.similarity === null ? 'no similarity' : `similarity ${item.similarity.toFixed(2)}`}</td>
                <td>{item.copies > 1 ? `+${item.copies - 1} copies` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Answer({
  text,
  items,
  web,
  talk,
}: {
  text: string;
  items: { key: string; source: string; summary: string }[];
  web: Web[];
  talk: Talk[];
}) {
  const numbers = citeNumbers(text);
  const tip = (key: string) => {
    const item = items.find((i) => i.key === key);
    if (item) return `${item.source}: ${item.summary.slice(0, 160)}`;
    const post = talk.find((t) => t.key === key);
    if (post) return `${post.source}, unreviewed: ${post.text.slice(0, 160)}`;
    const page = web.find((w) => w.key === key);
    return page ? `${page.title} (${page.url})` : undefined;
  };
  const inline = (line: string): ReactNode[] =>
    citeParts(line).map((p, i) =>
      'text' in p ? (
        p.text
      ) : (
        <a key={i} href={`#m-${p.cite}`} className="st-cite" title={tip(p.cite)}>
          [{numbers.get(p.cite)}]
        </a>
      ),
    );
  // What people wrote is kept apart from the sourced answer, in a box of its own: the heading "What people are saying" starts it, the next
  // heading ends it.
  const sections: ReactNode[] = [];
  let people: ReactNode[] | null = null;
  const endPeople = () => {
    if (!people) return;
    people.push(
      <p key="note" className="muted st-hint">
        This is what people wrote. Nobody checked it.
      </p>,
    );
    sections.push(
      <div key={`people${sections.length}`} className="st-people">
        {people}
      </div>,
    );
    people = null;
  };
  lookupBlocks(text).forEach((b, i) => {
    if (b.kind === 'h') {
      endPeople();
      if (/^what people are saying/i.test(b.lines[0]!)) people = [];
      (people ?? sections).push(<h4 key={i}>{b.lines[0]}</h4>);
      return;
    }
    const node =
      b.kind === 'ul' ? (
        <ul key={i}>
          {b.lines.map((l, j) => (
            <li key={j}>{inline(l)}</li>
          ))}
        </ul>
      ) : (
        <p key={i}>{inline(b.lines[0]!)}</p>
      );
    (people ?? sections).push(node);
  });
  endPeople();
  return (
    <div className="st-answer st-report">
      <h3 className="st-sub">Report</h3>
      {sections}
      <p className="muted st-hint">
        A model wrote this from the sources below: follow the numbers to check it. It cannot cite anything the search
        did not return.
      </p>
    </div>
  );
}

function WebPage({ page, number }: { page: Web; number: number | undefined }) {
  return (
    <article id={`m-${page.key}`} className={`st-found${page.cited ? ' cited' : ''}`}>
      <div className="st-found-head">
        {number !== undefined && <span className="st-cite">[{number}]</span>}
        <b>web</b>
        <a href={page.url} target="_blank" rel="noreferrer" className="muted st-tweet-link">
          open ↗
        </a>
        <span className="mono muted st-found-url">{page.url.replace(/^https?:\/\//, '').slice(0, 60)}</span>
      </div>
      <p className="st-found-title">{page.title}</p>
      <p className="st-found-body">{page.description}</p>
    </article>
  );
}

const TALK_KIND: Record<string, string> = {
  reddit_post: 'Reddit post',
  reddit_comment: 'Reddit comment',
  tweet: 'tweet',
  chan_post: '4chan post',
};

// What a person wrote, as written: never reviewed, so it says so.
function TalkPost({ post, number }: { post: Talk; number: number | undefined }) {
  return (
    <article id={`m-${post.key}`} className={`st-found unreviewed${post.cited ? ' cited' : ''}`}>
      <div className="st-found-head">
        {number !== undefined && <span className="st-cite">[{number}]</span>}
        <b>{TALK_KIND[post.kind] ?? 'post'}</b>
        <span className="st-unreviewed-tag">unreviewed</span>
        {post.url && (
          <a href={post.url} target="_blank" rel="noreferrer" className="muted st-tweet-link">
            open ↗
          </a>
        )}
        <span className="mono muted st-found-url">
          {post.source}
          {post.author && !post.source.includes(post.author) ? ` · ${post.author}` : ''} ·{' '}
          {post.publishedAt.slice(0, 10)}
        </span>
      </div>
      {post.title && <p className="st-found-title">{post.title}</p>}
      <p className="st-found-body">{post.text.length > 600 ? `${post.text.slice(0, 600)}…` : post.text}</p>
    </article>
  );
}

'use client';
// One research run: read again every two seconds while it runs, so the plan, each search and the money spent appear as they happen; when done,
// the report with numbered links to the sources it cites (our items and web pages), and everything else the run was shown.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Research, ResearchStep } from '../../api/contract';
import { researchApi } from '../lib/browserApi';
import * as f from '../lib/format';
import { ChangeNotice, useChanges } from '../lib/changes';
import { citeNumbers, citeParts, isLookupLive, lookupBlocks } from './lookup';
import { Found } from './LookupDetail';
import { foundText, RESEARCH_STATUS_TEXT, spentSoFar, TOOL_LABEL, traceBlocks } from './research';

type Web = NonNullable<Research['report']>['web'][number];

export function ResearchDetail({ initial }: { initial: Research }) {
  const [run, setRun] = useState(initial);
  const changes = useChanges();
  const { say } = changes;
  const latest = useRef(0);
  const live = isLookupLive(run.status);

  useEffect(() => {
    if (!live) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const mine = ++latest.current;
    async function tick() {
      try {
        const got = await researchApi.run(initial.id);
        if (stop || mine !== latest.current) return;
        setRun(got);
        if (isLookupLive(got.status)) timer = setTimeout(tick, 2000);
      } catch (err) {
        if (!stop) {
          say(`Could not read the run: ${(err as Error).message}`);
          timer = setTimeout(tick, 5000);
        }
      }
    }
    timer = setTimeout(tick, 2000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [initial.id, live, say]);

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
  const used = report
    ? [
        ...report.items.filter((i) => i.cited).map((item) => ({ key: item.key, item, page: undefined })),
        ...report.web.filter((w) => w.cited).map((page) => ({ key: page.key, item: undefined, page })),
      ].sort((a, b) => (numbers.get(a.key) ?? 0) - (numbers.get(b.key) ?? 0))
    : [];
  const otherItems = report ? report.items.filter((i) => !i.cited) : [];
  const otherWeb = report ? report.web.filter((w) => !w.cited) : [];

  return (
    <section className="st-ask-detail st-wide" aria-label={`Research ${run.id}`}>
      <ChangeNotice changes={changes} />
      <p className="st-ask-meta muted">
        Last {f.plural(run.days, 'day')} · {f.dayMonthTime(run.createdAt)} UTC
      </p>
      <p>{run.question}</p>

      <Meter spent={spent} cap={run.capUsd} />
      {live && (
        <div className="st-progress">
          <span className="mono">{RESEARCH_STATUS_TEXT[run.status]}…</span>
          <button type="button" className="link" onClick={cancel}>
            cancel
          </button>
        </div>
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
          <Answer text={report.text} items={report.items} web={report.web} />
          {report.removed > 0 && (
            <p className="muted st-hint">
              {f.plural(report.removed, 'citation')} the model wrote for sources it never retrieved{' '}
              {report.removed === 1 ? 'was' : 'were'} taken out.
            </p>
          )}

          {used.length > 0 && (
            <>
              <h3 className="st-sub">Used in the report</h3>
              <p className="muted st-hint">
                Open one to read the original. Our items are summaries a model wrote earlier; a web page is shown only
                as the short description the search gave.
              </p>
              {used.map((u) =>
                u.item ? (
                  <Found key={u.key} item={u.item} number={numbers.get(u.key)} />
                ) : (
                  <WebPage key={u.key} page={u.page!} number={numbers.get(u.key)} />
                ),
              )}
            </>
          )}
          {(otherItems.length > 0 || otherWeb.length > 0) && (
            <details className="st-more" open={used.length === 0}>
              <summary className="st-sub">
                Also shown to the model ({f.num(otherItems.length)} of our items, {f.num(otherWeb.length)} web pages)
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

// What the run did, in order: the plan, each search with the tools it called and what it found, and notes about the budget.
function Trace({ steps, open }: { steps: ResearchStep[]; open: boolean }) {
  const blocks = traceBlocks(steps);
  if (!blocks.length) return null;
  const searches = blocks.filter((b) => b.type === 'search').length;
  return (
    <details className="st-more st-trace" open={open}>
      <summary className="st-sub">How it searched ({f.plural(searches, 'search', 'searches')})</summary>
      {blocks.map((b, i) =>
        b.type === 'plan' ? (
          <p key={i} className="st-trace-plan">
            {b.text}
          </p>
        ) : b.type === 'note' ? (
          <p key={i} className="muted st-hint">
            {b.text}
          </p>
        ) : (
          <div key={i} className="st-trace-search">
            <p>
              <b>Search {b.id}</b> · {b.question}
            </p>
            {b.tools.map((t, j) => (
              <p key={j} className="mono muted st-trace-tool">
                {TOOL_LABEL[t.name] ?? t.name}: “{t.query}” → {foundText(t.name, t.found)}
              </p>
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

function Answer({
  text,
  items,
  web,
}: {
  text: string;
  items: { key: string; source: string; summary: string }[];
  web: Web[];
}) {
  const numbers = citeNumbers(text);
  const tip = (key: string) => {
    const item = items.find((i) => i.key === key);
    if (item) return `${item.source}: ${item.summary.slice(0, 160)}`;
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
  return (
    <div className="st-answer">
      <h3 className="st-sub">Report</h3>
      {lookupBlocks(text).map((b, i) =>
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

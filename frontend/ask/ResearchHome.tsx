'use client';
// The Research tab: the form, and the runs made before.
import Link from 'next/link';
import type { ResearchSummary } from '../../api/contract';
import { ChangeNotice, useChanges } from '../lib/changes';
import { ResearchForm } from './ResearchForm';
import { RESEARCH_STATUS_TEXT } from './research';

export function ResearchHome({ runs }: { runs: ResearchSummary[] }) {
  const changes = useChanges();
  return (
    <>
      <ChangeNotice changes={changes} />
      <ResearchForm changes={changes} />
      <RunList runs={runs} />
    </>
  );
}

// The runs made before: the sessions waiting for a person first, then the rest. `compact`: only the question of each, for the narrow list of the
// workspace (ResearchNew.tsx); the classic page shows the number, the cost and the state too.
export function RunList({ runs, compact }: { runs: ResearchSummary[]; compact?: boolean }) {
  const waiting = runs.filter((r) => r.status === 'waiting');
  const rest = runs.filter((r) => r.status !== 'waiting');
  return (
    <>
      {waiting.length > 0 && (
        <>
          <h3 className="st-sub">Waiting for a person · {waiting.length}</h3>
          {!compact && (
            <p className="muted st-hint">
              These sessions finished a round and are waiting for the person who asked, who can follow or drop their
              leads and go on.
            </p>
          )}
          {waiting.map((r) => (
            <RunRow key={r.id} run={r} compact={compact} />
          ))}
        </>
      )}
      {rest.length > 0 && (
        <>
          <h3 className="st-sub">Earlier research</h3>
          {rest.map((r) => (
            <RunRow key={r.id} run={r} compact={compact} />
          ))}
        </>
      )}
    </>
  );
}

function RunRow({ run: r, compact }: { run: ResearchSummary; compact?: boolean }) {
  if (compact)
    return (
      <Link href={`/research/${r.id}`} className="st-run-q">
        {r.question}
      </Link>
    );
  return (
    <Link href={`/research/${r.id}`} className="st-ask-row st-lookup-row">
      <span className="mono muted">#{r.id}</span>
      <span className="st-ask-q">{r.question}</span>
      <span className="muted mono">${r.costUsd.toFixed(3)}</span>
      <span className={`st-status ${r.status}`}>
        {r.mode === 'supervised' && r.status !== 'waiting' && r.status !== 'done' ? 'steered · ' : ''}
        {RESEARCH_STATUS_TEXT[r.status]}
        {r.status === 'done' && r.partial ? ' (partial)' : ''}
        {r.status === 'waiting' ? ` · round ${r.round}` : ''}
      </span>
    </Link>
  );
}

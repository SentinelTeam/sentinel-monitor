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
      {runs.length > 0 && (
        <>
          <h3 className="st-sub">Earlier research</h3>
          {runs.map((r) => (
            <Link key={r.id} href={`/ask/research/${r.id}`} className="st-ask-row st-lookup-row">
              <span className="mono muted">#{r.id}</span>
              <span className="st-ask-q">{r.question}</span>
              <span className="muted mono">${r.costUsd.toFixed(3)}</span>
              <span className={`st-status ${r.status}`}>
                {RESEARCH_STATUS_TEXT[r.status]}
                {r.status === 'done' && r.partial ? ' (partial)' : ''}
              </span>
            </Link>
          ))}
        </>
      )}
    </>
  );
}

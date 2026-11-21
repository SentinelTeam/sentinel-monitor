'use client';
// "Copy as markdown" and "download .md" for a finished report: the text is built by reportMarkdown (frontend/ask/research.ts).
import { useState } from 'react';
import { copyText, downloadMarkdown } from '../reader/files';

export function ReportExport({ markdown, runId }: { markdown: string; runId: number }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    setState((await copyText(markdown)) ? 'copied' : 'failed');
    setTimeout(() => setState('idle'), 1800);
  }
  return (
    <p className="muted st-hint st-export">
      <button type="button" className="link" onClick={copy} title="Copy the report and its sources as markdown">
        {state === 'copied' ? 'copied ✓' : state === 'failed' ? 'could not copy' : 'Copy as markdown'}
      </button>
      {' · '}
      <button
        type="button"
        className="link"
        onClick={() => downloadMarkdown(markdown, `research-${runId}.md`)}
        title={`Save the report and its sources as research-${runId}.md`}
      >
        Download .md
      </button>
    </p>
  );
}

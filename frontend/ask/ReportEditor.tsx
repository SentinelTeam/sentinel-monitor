'use client';
// Editing a finished report: a box with the text as stored ("[n12]" marks a source), what can be cited, and Save / Cancel. The server checks the citations
// again by the rules of the model's report (analyze/research/cite.ts): a key the run never retrieved is taken out, and so is a [d..] outside "What people are
// saying". What it took out is said after saving.
import { useState } from 'react';
import type { Research } from '../../api/contract';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';

type Report = NonNullable<Research['report']>;

// "2 citations were taken out": what the check removed from the text that was saved.
export function savedMessage(saved: { removed: number; misplaced: number }): string {
  const parts: string[] = [];
  if (saved.removed)
    parts.push(`${saved.removed} ${saved.removed === 1 ? 'citation' : 'citations'} of sources this run never found`);
  if (saved.misplaced)
    parts.push(
      `${saved.misplaced} ${saved.misplaced === 1 ? 'mark' : 'marks'} for what people wrote outside “What people are saying”`,
    );
  return parts.length ? `Report saved. Taken out: ${parts.join(' and ')}.` : 'Report saved.';
}

// The keys a person may cite, cited ones first: every item, page and post the model was shown.
function citable(report: Report): { key: string; label: string; cited: boolean }[] {
  const clip = (s: string) => (s.length > 90 ? `${s.slice(0, 90).replace(/\s+\S*$/, '')}…` : s);
  return [
    ...report.items.map((i) => ({ key: i.key, label: `${i.source}: ${clip(i.title ?? i.summary)}`, cited: i.cited })),
    ...report.web.map((w) => ({ key: w.key, label: `web: ${clip(w.title)}`, cited: w.cited })),
    ...(report.talk ?? []).map((t) => ({
      key: t.key,
      label: `what a person wrote, ${t.source}: ${clip(t.title ?? t.text)}`,
      cited: t.cited,
    })),
  ].sort((a, b) => Number(b.cited) - Number(a.cited));
}

export function ReportEditor({
  runId,
  report,
  changes,
  onSaved,
  onCancel,
}: {
  runId: number;
  report: Report;
  changes: Changes;
  onSaved: (message: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [text, setText] = useState(report.text);
  const [saving, setSaving] = useState(false);
  const keys = citable(report);
  const unchanged = text.trim() === report.text.trim();

  async function save() {
    setSaving(true);
    const saved = await changes.run(() => researchApi.editReport(runId, text));
    setSaving(false);
    if (saved) await onSaved(savedMessage(saved));
  }

  return (
    <div className="st-edit">
      <label htmlFor="report-text" className="st-sub">
        Edit the report
      </label>
      <p className="muted st-hint">
        A mark such as [n12] cites a source. When you save, a mark for a source this run never found is taken out, and a
        mark for what people wrote stays only under “What people are saying”. The model’s own text is kept, so you can
        restore it.
      </p>
      <textarea
        id="report-text"
        className="st-edit-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck
        rows={Math.min(30, Math.max(12, text.split('\n').length + 2))}
      />
      <details className="st-more">
        <summary className="st-sub">Marks you can use ({keys.length})</summary>
        <ul className="st-edit-keys">
          {keys.map((k) => (
            <li key={k.key}>
              <code>[{k.key}]</code> {k.label}
              {k.cited ? <span className="muted"> · cited now</span> : null}
            </li>
          ))}
        </ul>
      </details>
      <p className="st-ws-buttons">
        <button
          type="button"
          className="st-btn"
          disabled={saving || unchanged || text.trim().length < 20}
          onClick={save}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>{' '}
        <button type="button" className="link" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </p>
    </div>
  );
}

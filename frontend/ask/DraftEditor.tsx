'use client';
// The document of a research that is not finished: the person's own text (what they pasted when they asked, or their draft as last saved), or, while
// they have none, what the agent has established so far. While the session waits the person can edit and save it; the main agent reads the saved
// draft before the next round and builds the report on it (analyze/research/loop.ts: draftMessage). It is never changed by the agent.
import { useEffect, useRef, useState } from 'react';
import type { Research } from '../../api/schemas';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';
import { AnswerText } from './AnswerText';

const MAX = 20_000; // RESEARCH.draftMaxChars (analyze/config.ts)

export function DraftEditor({
  run,
  soFar,
  changes,
  onChange,
}: {
  run: Research;
  soFar: string | null; // what the agent has established so far, shown while the person has no draft of their own
  changes: Changes;
  onChange: (run: Research) => void;
}) {
  const session = run.session;
  const mine = session?.draft ?? null;
  const stored = mine ?? soFar ?? '';
  const [text, setText] = useState(stored);
  const [saving, setSaving] = useState(false);
  const base = useRef(stored);
  useEffect(() => {
    // What is stored changed (a round ended, or it was saved from another window): take it, unless the person has typed something they have not saved.
    setText((now) => (now === base.current ? stored : now));
    base.current = stored;
  }, [stored]);

  const canEdit = run.status === 'waiting' && !!session?.mayAct;
  const unsaved = text !== stored;
  async function save() {
    setSaving(true);
    try {
      const done = await changes.run(() => researchApi.command(run.id, { kind: 'draft', text: text.trim() }));
      if (done === undefined) return;
      onChange(await researchApi.run(run.id));
      changes.say('Draft saved. The agent reads it before the next round.');
    } finally {
      setSaving(false);
    }
  }

  if (!canEdit)
    return stored ? (
      <>
        <p className="muted st-hint">
          {mine !== null ? 'Your draft.' : 'What the agent has established so far.'} It can be edited when the agent
          stops and waits for you.
        </p>
        <AnswerText text={stored} run={run} />
      </>
    ) : (
      <p className="muted st-hint">The draft appears here when the first round ends.</p>
    );

  return (
    <div className="st-edit">
      <p className="muted st-hint">
        {mine !== null
          ? 'Your draft. The agent reads it before the next round and builds the report on it; it never changes it.'
          : stored
            ? 'What the agent has established so far. Edit it and save to make it your draft: the agent then reads it before the next round and builds the report on it.'
            : 'Write or paste your own text here and save it: the agent reads it before the next round and builds the report on it.'}{' '}
        A mark such as [n12] cites a source.
      </p>
      <textarea
        className="st-edit-text"
        aria-label="Draft"
        value={text}
        maxLength={MAX}
        disabled={saving}
        spellCheck
        rows={Math.min(34, Math.max(14, text.split('\n').length + 3))}
        onChange={(e) => setText(e.target.value)}
      />
      <p className="st-ws-buttons">
        <button type="button" className="st-btn" disabled={saving || !unsaved} onClick={() => void save()}>
          {saving ? 'Saving…' : unsaved ? 'Save my draft' : 'Saved'}
        </button>
        {unsaved && (
          <button type="button" className="link" disabled={saving} onClick={() => setText(stored)}>
            Undo my changes
          </button>
        )}
      </p>
    </div>
  );
}

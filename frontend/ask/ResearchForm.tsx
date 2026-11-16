'use client';
// The form of a research run. Pressing Research makes it and goes to its own page, where it can be followed.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';
import { CAPS, DAYS } from './research';

export function ResearchForm({ changes }: { changes: Changes }) {
  const router = useRouter();
  const [question, setQuestion] = useState('');
  const [days, setDays] = useState(7);
  const [cap, setCap] = useState(0.25);
  const [mode, setMode] = useState<'auto' | 'supervised'>('auto');
  const [starting, setStarting] = useState(false);

  async function start() {
    setStarting(true);
    const made = await changes.run(() => researchApi.start(question.trim(), days, cap, mode));
    if (!made) return setStarting(false);
    router.push(`/ask/research/${made.id}`);
  }

  return (
    <div className="st-ask-form st-lookup-form st-wide">
      <label className="st-label" htmlFor="research-question">
        What do you want to find out?
      </label>
      <textarea
        id="research-question"
        rows={3}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="How did the METR report on Anthropic spread, who pushed it, and what does the original say?"
      />
      <div className="st-add-row">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? 'Last day' : `Last ${d} days`}
            </option>
          ))}
        </select>
        <select value={cap} onChange={(e) => setCap(Number(e.target.value))} aria-label="Most it may spend">
          {CAPS.map((c) => (
            <option key={c} value={c}>
              Up to ${c.toFixed(2)}
            </option>
          ))}
        </select>
        <select value={mode} onChange={(e) => setMode(e.target.value as 'auto' | 'supervised')} aria-label="Who steers">
          <option value="auto">The agent works alone</option>
          <option value="supervised">I steer: it waits for me after every round</option>
        </select>
        <button
          type="button"
          className="st-btn primary"
          onClick={start}
          disabled={starting || question.trim().length < 10}
        >
          Research
        </button>
      </div>
      <p className="muted st-hint">
        Plans a few searches, looks through the items we kept and the web, and writes a short report where every claim
        names its source. It takes one to two minutes and stops at the amount you choose; a typical run costs under 10
        cents. For a quick look at one event, use Event lookup.
      </p>
    </div>
  );
}

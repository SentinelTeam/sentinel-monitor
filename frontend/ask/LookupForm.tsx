'use client';
// The form of an event lookup. Pressing Look up makes it and goes to its own page, where it can be followed.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { lookupApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';

const DAYS = [1, 3, 7, 14, 30];

export function LookupForm({ changes }: { changes: Changes }) {
  const router = useRouter();
  const [description, setDescription] = useState('');
  const [days, setDays] = useState(3);
  const [starting, setStarting] = useState(false);

  async function start() {
    setStarting(true);
    const made = await changes.run(() => lookupApi.start(description.trim(), days));
    if (!made) return setStarting(false);
    router.push(`/research/lookup/${made.id}`);
  }

  return (
    <div className="st-ask-form st-lookup-form">
      <label className="st-label" htmlFor="lookup-description">
        Describe the event
      </label>
      <textarea
        id="lookup-description"
        rows={3}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Russia says it tested a new missile on 10 November. What do we have about it?"
      />
      <div className="st-add-row">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? 'Last day' : `Last ${d} days`}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="st-btn primary"
          onClick={start}
          disabled={starting || description.trim().length < 10}
        >
          Look up
        </button>
      </div>
      <p className="muted st-hint">
        Looks through the items we kept (news, Reddit, tweets, 4chan) and writes what they say, the different
        perspectives and what is missing. It costs a few cents and takes under a minute.
      </p>
    </div>
  );
}

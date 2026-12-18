'use client';
// The reviewer's marks for one forecasting question: four criteria from 1 (poor) to 5 (excellent), and notes. A mark is saved when it is
// clicked (again to take it back); the notes when the box is left.
import { useState } from 'react';
import type { ForecastRating } from '../../api/schemas';
import { rateForecastQuestion } from '../lib/browserApi';

const CRITERIA = [
  ['interesting', 'Interesting', 'Would an analyst of global risks want to know the answer?'],
  ['original', 'Original', 'Is it more than the obvious question about this storyline?'],
  ['verifiable', 'Verifiable', 'On the deadline, could you find the answer in about ten minutes?'],
  ['clear', 'Clear resolution', 'Would two people reading the rule agree on yes or no?'],
] as const;
const EMPTY: ForecastRating = { interesting: null, original: null, verifiable: null, clear: null, notes: '' };

export function QuestionRating({ id, initial }: { id: number; initial: ForecastRating | null }) {
  const [rating, setRating] = useState<ForecastRating>(initial ?? EMPTY);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | string>('idle');

  const save = async (next: ForecastRating) => {
    setRating(next);
    setState('saving');
    try {
      await rateForecastQuestion(id, next);
      setState('saved');
    } catch (e) {
      setState((e as Error).message || 'not saved');
    }
  };

  return (
    <div className="q-rating">
      {CRITERIA.map(([key, label, hint]) => (
        <div key={key} className="q-rating-row">
          <span className="q-rating-label" title={hint}>
            {label}
          </span>
          <span className="q-marks" role="group" aria-label={`${label}, from 1 (poor) to 5 (excellent)`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={rating[key] === n}
                onClick={() => save({ ...rating, [key]: rating[key] === n ? null : n })}
              >
                {n}
              </button>
            ))}
          </span>
        </div>
      ))}
      <textarea
        className="q-rating-notes"
        rows={2}
        maxLength={2000}
        placeholder="Notes"
        aria-label="Notes"
        value={rating.notes}
        onChange={(e) => setRating({ ...rating, notes: e.target.value })}
        onBlur={() => rating.notes !== (initial?.notes ?? '') && save(rating)}
      />
      <span className="muted q-rating-state" role="status">
        {state === 'idle' ? '' : state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : `Not saved: ${state}`}
      </span>
    </div>
  );
}

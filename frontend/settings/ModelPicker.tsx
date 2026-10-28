'use client';
// Looks through the models a setting could use: a search box and the list with prices. Nothing can be chosen yet; the current model is marked.
// The list is asked for when the person opens it (the API keeps OpenRouter's list for an hour).
import { useState } from 'react';
import type { ModelOption } from '../../api/contract';
import { modelsApi } from '../lib/browserApi';
import { context, dollars, filterModels } from './models';

const SHOWN = 40;

export function ModelPicker({ current }: { current: string }) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');

  async function toggle() {
    setOpen(!open);
    if (open || models) return;
    try {
      setModels(await modelsApi.list());
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const found = models ? filterModels(models, text) : [];
  return (
    <div className="as-pick">
      <button type="button" className="link" onClick={toggle} aria-expanded={open}>
        {open ? 'Close the list' : 'See the models'}
      </button>
      {open && (
        <div className="as-pick-panel">
          {error && <p className="muted">Could not read the list: {error}</p>}
          {!error && !models && <p className="muted">Reading the list…</p>}
          {models && (
            <>
              <input
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Search by name"
                aria-label="Search the models"
              />
              <p className="muted as-pick-note">
                {found.length === models.length
                  ? `${models.length} models`
                  : `${found.length} of ${models.length} models`}{' '}
                that can answer in the form these calls need. Prices are per million tokens. A choice cannot be saved
                yet.
              </p>
              <div className="as-pick-list">
                {found.slice(0, SHOWN).map((m) => (
                  <div key={m.id} className={`as-pick-row${m.id === current ? ' current' : ''}`}>
                    <span>
                      {m.name}
                      {m.id === current && <span className="muted"> · in use</span>}
                      <span className="muted as-pick-id">{m.id}</span>
                    </span>
                    <span className="mono as-pick-price">
                      {dollars(m.inputPerMillion)} in · {dollars(m.outputPerMillion)} out
                    </span>
                    <span className="mono muted as-pick-ctx">{context(m.contextLength)}</span>
                  </div>
                ))}
                {found.length > SHOWN && <p className="muted">{found.length - SHOWN} more: type to narrow the list.</p>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

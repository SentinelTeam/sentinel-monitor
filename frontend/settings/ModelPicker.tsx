'use client';
// Looks through the models a setting could use, and changes the setting to one: a search box and the list with prices; "Use" asks to confirm with
// the change of price and the hosts the model could be pinned to (suggested by api/model-hosts.ts, the person decides). A change is saved by the
// API and the analysis uses it within about a minute. The list is asked for when the person opens it (the API keeps OpenRouter's list for an hour).
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ModelHosts, ModelOption } from '../../api/contract';
import { modelsApi } from '../lib/browserApi';
import { context, dollars, filterModels, priceChange } from './models';

const SHOWN = 40;

export function ModelPicker({
  settingKey,
  current,
  changed,
}: {
  settingKey: string;
  current: string;
  changed: boolean; // the model was set on this page: it can go back to the default
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<{ model: ModelOption; hosts: ModelHosts | null } | null>(null);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [pinOn, setPinOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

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

  async function pick(model: ModelOption) {
    setChoice({ model, hosts: null });
    setError('');
    try {
      const hosts = await modelsApi.hosts(model.id);
      setChoice({ model, hosts });
      setPinOn(hosts.pin);
      setPinned(new Set(hosts.hosts.filter((h) => h.suggested).map((h) => h.name)));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function run(change: () => Promise<unknown>, said: string) {
    setBusy(true);
    try {
      await change();
      setChoice(null);
      setOpen(false);
      setDone(said);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  const save = () =>
    choice &&
    run(
      () => modelsApi.use(settingKey, choice.model.id, pinOn ? [...pinned] : null),
      `Saved. The analysis uses ${choice.model.name} within about a minute.`,
    );

  const found = models ? filterModels(models, text) : [];
  const now = models?.find((m) => m.id === current);
  const hosts = choice?.hosts;
  return (
    <div className="as-pick">
      <button type="button" className="link" onClick={toggle} aria-expanded={open}>
        {open ? 'Close the list' : 'Change the model'}
      </button>
      {changed && (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() =>
            run(() => modelsApi.reset(settingKey), 'Back to the default. The analysis uses it within about a minute.')
          }
        >
          Back to default
        </button>
      )}
      {done && <span className="muted as-pick-done">{done}</span>}
      {open && (
        <div className="as-pick-panel">
          {error && <p className="muted">{error}</p>}
          {!error && !models && <p className="muted">Reading the list…</p>}
          {choice ? (
            <div className="as-pick-confirm">
              <p>
                Use <strong>{choice.model.name}</strong> <span className="muted">({choice.model.id})</span>?
              </p>
              <p className="muted">{priceChange(now, choice.model)}</p>
              {!hosts && !error && <p className="muted">Reading its hosts…</p>}
              {hosts && hosts.hosts.length > 0 && (
                <>
                  <label className="as-pick-pin">
                    <input type="checkbox" checked={pinOn} onChange={(e) => setPinOn(e.target.checked)} /> Pin to named
                    hosts
                    <span className="muted">
                      {' '}
                      {hosts.pin
                        ? '(many hosts serve it, at different precision and price)'
                        : '(few hosts serve it: a pin gains little)'}
                    </span>
                  </label>
                  {pinOn &&
                    hosts.hosts.map((h) => (
                      <label key={h.name} className="as-pick-host">
                        <input
                          type="checkbox"
                          checked={pinned.has(h.name)}
                          onChange={(e) => {
                            const next = new Set(pinned);
                            if (e.target.checked) next.add(h.name);
                            else next.delete(h.name);
                            setPinned(next);
                          }}
                        />
                        <span>
                          {h.name}
                          {h.suggested && <span className="muted"> · suggested</span>}
                        </span>
                        <span className="mono muted">
                          {dollars(h.inputPerMillion)} in · {h.quantization} · up {h.uptimeDay}%
                          {!h.structured && ' · no structured outputs'}
                          {!h.up && ' · down now'}
                        </span>
                      </label>
                    ))}
                </>
              )}
              <div className="as-pick-actions">
                <button
                  type="button"
                  className="st-btn primary"
                  disabled={busy || !hosts || (pinOn && pinned.size === 0)}
                  onClick={save}
                >
                  Use this model
                </button>
                <button type="button" className="st-btn" disabled={busy} onClick={() => setChoice(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            models && (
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
                  that can answer in the form these calls need. Prices are per million tokens.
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
                      {m.id !== current && (
                        <button type="button" className="link" onClick={() => pick(m)}>
                          Use
                        </button>
                      )}
                    </div>
                  ))}
                  {found.length > SHOWN && (
                    <p className="muted">{found.length - SHOWN} more: type to narrow the list.</p>
                  )}
                </div>
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}

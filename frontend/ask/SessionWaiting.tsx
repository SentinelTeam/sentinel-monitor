'use client';
// A supervised research session that has finished a round and waits (docs/designs/research-session.md, direction B "The order"): one column
// (what the agent found, the leads to decide, the evidence) and a right rail, "Round N", that lists what the next round will do and has the buttons.
// A choice is a command to the API; nothing runs until the person starts the round.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Research, ResearchSession } from '../../api/contract';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';
import * as f from '../lib/format';
import {
  choiceOf,
  closingNotice,
  earlierLeads,
  leadOutcome,
  leadSources,
  openLeads,
  roundList,
  roundSentence,
  type LeadChoice,
  TOOL_LABEL,
  KIND_LABEL,
  foundText,
} from './research';

type Props = {
  run: Research;
  session: ResearchSession;
  changes: Changes;
  onChange: (run: Research) => void; // the run as it is after what the person did
};

export function SessionWaiting({ run, session, changes, onChange }: Props) {
  const [busy, setBusy] = useState(false);
  // The next-round box floats at the bottom right of the screen until the page reaches its own place, right after Data; there it is a section.
  const anchor = useRef<HTMLDivElement>(null);
  const [floating, setFloating] = useState(true);
  useEffect(() => {
    const el = anchor.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(([e]) => {
      if (e) setFloating(!e.isIntersecting && e.boundingClientRect.top > 0); // its place is below the screen
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const may = session.mayAct;
  const next = run.round + 1;
  const open = openLeads(run, session);
  const earlier = earlierLeads(run, session);
  const lines = roundList(run, session);
  const notice = closingNotice(session.closesAt, new Date());
  const canSteer = may && session.canContinue;

  async function send(body: Parameters<typeof researchApi.command>[1]) {
    setBusy(true);
    try {
      const done = await changes.run(() => researchApi.command(run.id, body));
      if (done !== undefined) onChange(await researchApi.run(run.id));
    } finally {
      setBusy(false);
    }
  }
  const choose = (lead: string, choice: LeadChoice) => send({ kind: 'lead_choice', lead, choice });
  // Checks: one at a time (the one not decided yet blocks the others), each held until the person uses or discards it.
  const undecided = session.checks.find((c) => c.decision === null && c.status !== 'failed');
  async function check(lead: string) {
    setBusy(true);
    try {
      const done = await changes.run(() => researchApi.check(run.id, lead));
      if (done !== undefined) onChange(await researchApi.run(run.id));
    } finally {
      setBusy(false);
    }
  }
  async function decide(id: number, decision: 'use' | 'discard') {
    setBusy(true);
    try {
      const done = await changes.run(() => researchApi.decide(run.id, id, decision));
      if (done !== undefined) onChange(await researchApi.run(run.id));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="st-sess-a">
      <div className="st-sess-main">
        {notice && <p className="st-sess-banner warn">{notice}</p>}
        {run.error && (
          <p className="st-sess-banner err">
            Round {next} failed: {run.error}. Your choices are kept, and so is everything earlier rounds found.
          </p>
        )}
        {!may && (
          <p className="st-sess-banner">
            Only {run.createdByName ?? 'the person who asked'} or an administrator can steer this session. You can read
            it.
          </p>
        )}

        <details className="st-more st-data" open>
          <summary className="st-sub">Data</summary>
          <div className="st-sess-grid">
            <div className="st-sess-left">
              <details className="st-more st-leads" open>
                <summary className="st-sub">
                  Leads · {open.length} <span className="muted st-hint">what the agent saw but could not check</span>
                </summary>
                {open.length === 0 && (
                  <p className="muted st-hint">Nothing to decide. Write the report now, or stop here.</p>
                )}
                {open.map((lead) => {
                  const choice = choiceOf(session, lead.id);
                  const sources = leadSources(session, lead);
                  return (
                    <div key={lead.id} className={`st-lead${choice === 'drop' ? ' dropped' : ''}`}>
                      <p className="st-lead-text">{lead.text}</p>
                      <p className="st-lead-from mono muted">
                        {lead.manual ? 'added by you · ' : 'raised by the agent · '}
                        {sources.length > 0 && 'from '}
                        {sources.map((s, i) => (
                          <span key={s.key}>
                            {i > 0 && ' · '}[{s.key}] {s.label}
                          </span>
                        ))}
                      </p>
                      {(lead.matters || lead.howToCheck) && (
                        <dl className="st-lead-notes">
                          {lead.matters && (
                            <>
                              <dt>Why it matters</dt>
                              <dd>{lead.matters}</dd>
                            </>
                          )}
                          {lead.howToCheck && (
                            <>
                              <dt>How to check</dt>
                              <dd>{lead.howToCheck}</dd>
                            </>
                          )}
                        </dl>
                      )}
                      {canSteer && (
                        <fieldset
                          className="st-lead-choice seg"
                          disabled={busy}
                          aria-label={`What to do with this lead`}
                        >
                          {(['follow', 'drop'] as const).map((c) => (
                            <label
                              key={c}
                              title={
                                c === 'follow'
                                  ? `Round ${next} will search this lead in our items and on the web.`
                                  : 'Forget this lead. The agent will not raise it again.'
                              }
                            >
                              <input
                                type="radio"
                                name={`lead-${lead.id}`}
                                checked={choice === c}
                                onChange={() => void choose(lead.id, c)}
                              />{' '}
                              {c === 'follow' ? 'Follow' : 'Drop'}
                            </label>
                          ))}
                          {choice !== 'drop' && (
                            <CheckButton
                              checks={session.checks.filter((c) => c.lead === lead.id && c.decision !== 'discard')}
                              blockedBy={undecided && undecided.lead !== lead.id ? undecided.lead : null}
                              onCheck={() => void check(lead.id)}
                            />
                          )}
                          {choice === 'drop' && (
                            <span className="st-lead-outcome off">Dropped. The agent will not raise it again.</span>
                          )}
                        </fieldset>
                      )}
                      {canSteer && choice !== 'drop' && (
                        <LeadCheck
                          checks={session.checks.filter((c) => c.lead === lead.id && c.decision !== 'discard')}
                          blockedBy={undecided && undecided.lead !== lead.id ? undecided.lead : null}
                          busy={busy}
                          next={next}
                          onDecide={(id, d) => void decide(id, d)}
                        />
                      )}
                    </div>
                  );
                })}
                {canSteer && (
                  <AddLead
                    busy={busy}
                    next={next}
                    onAdd={async (lead) => {
                      setBusy(true);
                      try {
                        const done = await changes.run(() => researchApi.addLead(run.id, lead));
                        if (done === undefined) return false;
                        onChange(await researchApi.run(run.id));
                        return true;
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                )}
                {!session.canContinue && open.length > 0 && (
                  <p className="muted st-hint">
                    This is the last round allowed (rounds or money are used up). The leads above are listed under the
                    gaps in the report.
                  </p>
                )}

                {earlier.length > 0 && (
                  <details className="st-more st-leads-old">
                    <summary className="st-sub">From earlier rounds · {earlier.length}</summary>
                    {earlier.map((lead) => (
                      <p key={lead.id} className="st-lead-old">
                        {lead.text}{' '}
                        <span className="muted">
                          · round {lead.round}: {leadOutcome(session, lead)}
                        </span>
                      </p>
                    ))}
                  </details>
                )}
              </details>
            </div>
            <div className="st-sess-side">
              <Evidence session={session} />
            </div>
          </div>
        </details>
        <div ref={anchor} className="st-nextanchor" />
        <details className={`st-more st-nextbox${floating ? ' floating' : ''}`} open>
          <summary className="st-sub">Next round · {session.canContinue ? `round ${next}` : 'the report'}</summary>
          <div className="st-next" id="next-round">
            <p className="st-next-sentence">
              <span className="muted st-next-label">{session.canContinue ? `Round ${next}` : 'Report'}</span>{' '}
              {session.canContinue
                ? roundSentence(next, lines)
                : 'No round is left. The report is written from what the agent has found.'}
              {session.canContinue && lines.some((l) => l.by === 'agent') && (
                <span className="muted st-hint"> Leads you leave alone are followed.</span>
              )}
            </p>
            <div className="st-next-buttons">
              <button
                type="button"
                className={session.canContinue && open.length > 0 ? 'st-btn outline' : 'st-btn blue'}
                disabled={!may || busy}
                onClick={() => void send({ kind: 'write_report' })}
              >
                Write the report now
              </button>
              {session.canContinue && (
                <button
                  type="button"
                  className="st-btn dark"
                  disabled={!may || busy}
                  onClick={() => void send({ kind: 'continue' })}
                >
                  {run.error ? `Run round ${next} again` : `Start round ${next}`}
                </button>
              )}
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}

// The "Check it now" button, in the row of Follow and Drop. It hides while a check runs or waits for a decision (LeadCheck shows that).
function CheckButton({
  checks,
  blockedBy,
  onCheck,
}: {
  checks: ResearchSession['checks'];
  blockedBy: string | null;
  onCheck: () => void;
}) {
  const last = checks.at(-1);
  const running = last && (last.status === 'queued' || last.status === 'working');
  const pending = last && last.status === 'done' && last.decision === null;
  if (running || pending) return null;
  return (
    <button
      type="button"
      className="st-check-btn"
      disabled={blockedBy !== null}
      title={
        blockedBy
          ? `Use or discard the check on lead ${blockedBy} first`
          : 'Run one search for this lead now, without starting the round. You decide whether to use what it finds.'
      }
      onClick={onCheck}
    >
      {last?.status === 'failed' || last?.decision === 'use' ? 'Check it again' : 'Check it now'}
    </button>
  );
}

// What a check found: the searcher's words, and the sources it retrieved that the session did not have.
function CheckFound({ check }: { check: ResearchSession['checks'][number] }) {
  return (
    <>
      <p className="st-check-text">{check.findings}</p>
      {(['items', 'web', 'talk'] as const).some((k) => check.found[k].length > 0) && (
        <div className="st-check-new">
          {check.found.items.map((i) => (
            <p key={i.key} className="st-ev-row">
              <Linked url={i.url}>{i.title ?? i.summary.slice(0, 120)}</Linked>
            </p>
          ))}
          {check.found.web.map((w) => (
            <p key={w.key} className="st-ev-row">
              <Linked url={w.url}>{w.title}</Linked>
            </p>
          ))}
          {check.found.talk.map((t) => (
            <p key={t.key} className="st-ev-row">
              <span>
                <Linked url={t.url}>{t.title ?? t.text.slice(0, 140)}</Linked>
              </span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

// "Check it now" on a lead: the button, and under it what the check is doing or found, held until the person uses or discards it.
function LeadCheck({
  checks,
  blockedBy,
  busy,
  next,
  onDecide,
}: {
  checks: ResearchSession['checks'];
  blockedBy: string | null;
  busy: boolean;
  next: number;
  onDecide: (id: number, decision: 'use' | 'discard') => void;
}) {
  const last = checks.at(-1);
  const running = last && (last.status === 'queued' || last.status === 'working');
  const pending = last && last.status === 'done' && last.decision === null;
  return (
    <div className="st-check">
      {blockedBy && !running && !pending && (
        <span className="muted st-hint"> Use or discard the check on {blockedBy} first.</span>
      )}
      {running && (
        <div className="st-check-live">
          <p>{last.status === 'queued' ? 'Waiting for the research worker to take it…' : 'Checking…'}</p>
          {last.calls.length > 0 && (
            <ul>
              {last.calls.map((c, i) => (
                <li key={i} className="mono">
                  {TOOL_LABEL[c.name] ?? c.name}: “{c.query}”{' '}
                  <span className="muted">
                    →{' '}
                    {foundText(
                      c.name,
                      Array.from({ length: c.found }, () => ''),
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {last?.status === 'failed' && (
        <p className="muted st-hint">The check failed: {last.error ?? 'no reason was kept'}.</p>
      )}
      {checks
        .filter((c) => c.decision === 'use')
        .map((c) => (
          <div key={c.id} className="st-check-used">
            <p className="st-check-usedhead">✓ Used in round {next}</p>
            <p className="muted st-hint">Its sources are in the evidence, and round {next} knows what it found.</p>
            <CheckFound check={c} />
          </div>
        ))}
      {pending && (
        <div className="st-check-found">
          <p className="st-check-head">What the check found · held, not in the evidence yet</p>
          <CheckFound check={last} />
          <div className="st-check-actions">
            <button type="button" className="st-btn blue" disabled={busy} onClick={() => onDecide(last.id, 'use')}>
              Use it in round {next}
            </button>
            <button type="button" className="st-btn" disabled={busy} onClick={() => onDecide(last.id, 'discard')}>
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Everything the main model was shown, in three groups.
function Evidence({ session }: { session: ResearchSession }) {
  const { items, web, talk } = session.evidence;
  const total = items.length + web.length + talk.length;
  if (total === 0) return null;
  return (
    <details className="st-more st-evidence" open>
      <summary className="st-sub st-sess-evhead">Evidence · {total} shown to the model</summary>
      {items.length > 0 && (
        <details className="st-ev-group" open>
          <summary className="st-ev-head">Our items · {items.length}</summary>
          {items.map((i) => (
            <p key={i.key} id={`m-${i.key}`} className="st-ev-row">
              <Linked url={i.url}>{i.title ?? i.summary.slice(0, 120)}</Linked>
              <span className="muted st-hint">
                {i.source} · {f.dayMonth(i.publishedAt)}
              </span>
            </p>
          ))}
        </details>
      )}
      {web.length > 0 && (
        <details className="st-ev-group" open>
          <summary className="st-ev-head">The web · {web.length}</summary>
          {web.map((w) => (
            <p key={w.key} id={`m-${w.key}`} className="st-ev-row">
              <Linked url={w.url}>{w.title}</Linked>
              <span className="muted st-hint">{w.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</span>
            </p>
          ))}
        </details>
      )}
      {talk.length > 0 && (
        <details className="st-ev-group" open>
          <summary className="st-ev-head">Discussions · {talk.length}</summary>
          <p className="muted st-hint">What people wrote. The report cites them only under “What people are saying”.</p>
          {talk.map((t) => (
            <p key={t.key} id={`m-${t.key}`} className="st-ev-row">
              <Linked url={t.url}>{t.title ?? t.text.slice(0, 140)}</Linked>
              <span className="muted st-hint">
                {KIND_LABEL[t.kind] ?? 'post'} · {t.source} · {f.dayMonth(t.publishedAt)}
              </span>
            </p>
          ))}
        </details>
      )}
    </details>
  );
}

// The title of an evidence row, a link to the source when it has an address.
function Linked({ url, children }: { url: string | null; children: ReactNode }) {
  if (!url) return <span>{children}</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="st-ev-link">
      {children}
    </a>
  );
}

// A lead the person adds by hand, with the same notes an agent's lead has. It starts as "Follow", like the agent's.
function AddLead({
  busy,
  next,
  onAdd,
}: {
  busy: boolean;
  next: number;
  onAdd: (lead: { text: string; matters?: string; howToCheck?: string }) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [matters, setMatters] = useState('');
  const [check, setCheck] = useState('');
  const ready = text.trim().length >= 5;
  async function submit() {
    const added = await onAdd({
      text: text.trim(),
      ...(matters.trim() ? { matters: matters.trim() } : {}),
      ...(check.trim() ? { howToCheck: check.trim() } : {}),
    });
    if (added) {
      setText('');
      setMatters('');
      setCheck('');
    }
  }
  return (
    <details className="st-more st-addlead">
      <summary className="st-sub">Add a lead</summary>
      <form
        className="st-addlead-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void submit();
        }}
      >
        <label>
          <span>What to look into</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="A claim, a name or an event the agent did not raise"
          />
        </label>
        <label>
          <span>Why it matters</span>
          <textarea
            value={matters}
            onChange={(e) => setMatters(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="What it would change in the answer if it were true (optional)"
          />
        </label>
        <label>
          <span>How to check</span>
          <textarea
            value={check}
            onChange={(e) => setCheck(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="What would confirm or refute it (optional)"
          />
        </label>
        <div className="st-addlead-row">
          <button type="submit" className="st-btn" disabled={!ready || busy}>
            Add lead
          </button>
          <span className="muted st-hint">It starts as Follow: round {next} will search it.</span>
        </div>
      </form>
    </details>
  );
}

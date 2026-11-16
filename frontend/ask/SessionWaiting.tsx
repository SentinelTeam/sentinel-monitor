'use client';
// A supervised research session that has finished a round and waits (docs/designs/research-session.md, direction B "The order"): one column
// (what the agent found, the leads to decide, the evidence) and a right rail, "Round N", that lists what the next round will do and has the buttons.
// A choice is a command to the API; nothing runs until the person starts the round.
import { useState } from 'react';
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
  type LeadChoice,
} from './research';

type Props = {
  run: Research;
  session: ResearchSession;
  changes: Changes;
  onChange: (run: Research) => void; // the run as it is after what the person did
};

export function SessionWaiting({ run, session, changes, onChange }: Props) {
  const [busy, setBusy] = useState(false);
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

  const raised = open.length;
  return (
    <div className="st-sess-grid">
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

        <p className="st-sess-brief">
          Round {run.round} found {f.plural(session.evidence.items.length, 'item')} of ours and{' '}
          {f.plural(session.evidence.web.length, 'web page')}
          {session.evidence.talk.length > 0 &&
            `, and read ${f.plural(session.evidence.talk.length, 'discussion post')}`}
          .{' '}
          {raised > 0
            ? `It raised ${f.plural(raised, 'lead')} it could not check. Your choices collect in the round ${next} list on the right. Anything you leave alone, the agent decides.`
            : 'It raised no lead it could not check.'}
        </p>

        <h3 className="st-sub">Leads the agent could not check · {open.length}</h3>
        {open.length === 0 && <p className="muted st-hint">Nothing to decide. Write the report now, or stop here.</p>}
        {open.map((lead) => {
          const choice = choiceOf(session, lead.id);
          const sources = leadSources(session, lead);
          return (
            <div key={lead.id} className={`st-lead${choice === 'drop' ? ' dropped' : ''}`}>
              <p className="st-lead-text">{lead.text}</p>
              <p className="st-lead-from mono muted">
                {sources.length > 0 && 'from '}
                {sources.map((s, i) => (
                  <span key={s.key}>
                    {i > 0 && ' · '}[{s.key}] {s.label}
                  </span>
                ))}
                {sources.some((s) => s.unreviewed) && <span className="st-unreviewed-tag"> unreviewed source</span>}
              </p>
              {canSteer && (
                <fieldset className="st-lead-choice" disabled={busy} aria-label={`What to do with this lead`}>
                  {(['follow', 'agent', 'drop'] as const).map((c) => (
                    <label key={c}>
                      <input
                        type="radio"
                        name={`lead-${lead.id}`}
                        checked={choice === c}
                        onChange={() => void choose(lead.id, c)}
                      />{' '}
                      {c === 'follow'
                        ? 'Follow'
                        : c === 'drop'
                          ? 'Drop'
                          : `Let the agent ${lead.suggestion === 'follow' ? 'follow' : 'skip'}`}
                    </label>
                  ))}
                  {lead.why && <span className="muted st-hint st-lead-why">the agent: {lead.why}</span>}
                </fieldset>
              )}
            </div>
          );
        })}
        {!session.canContinue && open.length > 0 && (
          <p className="muted st-hint">
            This is the last round allowed (rounds or money are used up). The leads above are listed under the gaps in
            the report.
          </p>
        )}

        {earlier.length > 0 && (
          <>
            <h3 className="st-sub">From earlier rounds</h3>
            {earlier.map((lead) => (
              <p key={lead.id} className="st-lead-old">
                {lead.text}{' '}
                <span className="muted">
                  · round {lead.round}: {leadOutcome(session, lead)}
                </span>
              </p>
            ))}
          </>
        )}

        <Evidence session={session} />
      </div>

      <aside className="st-rail" aria-label={`Round ${next} list`}>
        <h3 className="st-rail-title">{session.canContinue ? `Round ${next}` : 'Report'}</h3>
        <p className="muted st-hint">
          {session.canContinue
            ? 'Your choices so far. Nothing runs until you start the round.'
            : 'No round is left. The report is written from what the agent has found.'}
        </p>
        {session.canContinue && lines.length === 0 && <p className="muted st-hint">No leads to decide.</p>}
        {session.canContinue &&
          lines.map((l) => (
            <div key={l.lead} className="st-rail-line">
              <p>
                <b>{l.verb}:</b> {l.text}
              </p>
              <p className="muted st-hint">
                {l.by === 'you' ? 'you' : 'the agent’s suggestion'}
                {l.by === 'you' && may && (
                  <>
                    {' · '}
                    <button type="button" className="link" onClick={() => void choose(l.lead, 'agent')} disabled={busy}>
                      undo
                    </button>
                  </>
                )}
              </p>
            </div>
          ))}
        <div className="st-rail-buttons">
          {session.canContinue && (
            <button
              type="button"
              className="st-btn blue"
              disabled={!may || busy}
              onClick={() => void send({ kind: 'continue' })}
            >
              {run.error ? `Run round ${next} again` : `Start round ${next}`}
            </button>
          )}
          <button
            type="button"
            className={session.canContinue && open.length > 0 ? 'st-btn outline' : 'st-btn blue'}
            disabled={!may || busy}
            onClick={() => void send({ kind: 'write_report' })}
          >
            Write the report now
          </button>
        </div>
        {session.canContinue && lines.some((l) => l.by === 'agent') && (
          <p className="muted st-hint">If you start without choosing, the agent follows its own suggestions.</p>
        )}
      </aside>
    </div>
  );
}

// Everything the main model was shown, in three groups. The discussions are in the amber box: nobody checked them.
function Evidence({ session }: { session: ResearchSession }) {
  const { items, web, talk } = session.evidence;
  const total = items.length + web.length + talk.length;
  if (total === 0) return null;
  return (
    <>
      <h3 className="st-sub">Evidence · {total} shown to the model</h3>
      {items.length > 0 && (
        <div className="st-ev-group">
          <p className="st-ev-head">Our items · {items.length}</p>
          {items.map((i) => (
            <p key={i.key} className="st-ev-row">
              <span className="mono muted st-ev-key">{i.key}</span>
              <span>{i.title ?? i.summary.slice(0, 120)}</span>
              <span className="muted st-hint">
                {i.source} · {f.dayMonth(i.publishedAt)}
              </span>
            </p>
          ))}
        </div>
      )}
      {web.length > 0 && (
        <div className="st-ev-group">
          <p className="st-ev-head">The web · {web.length}</p>
          {web.map((w) => (
            <p key={w.key} className="st-ev-row">
              <span className="mono muted st-ev-key">{w.key}</span>
              <span>{w.title}</span>
              <span className="muted st-hint">{w.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</span>
            </p>
          ))}
        </div>
      )}
      {talk.length > 0 && (
        <div className="st-ev-group unreviewed">
          <p className="st-ev-head">Discussions · unreviewed · {talk.length}</p>
          <p className="muted st-hint">
            Nobody checked these. The report cites them only under “What people are saying”.
          </p>
          {talk.map((t) => (
            <p key={t.key} className="st-ev-row">
              <span className="mono muted st-ev-key">{t.key}</span>
              <span>{t.title ?? t.text.slice(0, 140)}</span>
              <span className="muted st-hint">
                {t.source} · {f.dayMonth(t.publishedAt)}
              </span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

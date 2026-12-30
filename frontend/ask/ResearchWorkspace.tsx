'use client';
// The workspace of a research run (docs/designs/research-session.md): the views of the run on the left (the report, the evidence, the leads, the
// search, the search flow: each is a component the classic page has too), and on the right the conversation, drawn from what is stored
// (threadOf in research.ts) with the box to tell the agent what to do next. The classic page stays one switch away.
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Research, ResearchLead } from '../../api/schemas';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';
import * as f from '../lib/format';
import { AnswerText } from './AnswerText';
import { usePanes } from './panes';
import type { Seed } from './SessionWaiting';
import {
  choiceOf,
  firstParagraph,
  foundText,
  isReadingWait,
  leadOutcome,
  openLeads,
  plainText,
  roundList,
  roundSentence,
  threadOf,
  TOOL_LABEL,
  type LeadChoice,
  type ThreadMessage,
} from './research';

export type Lens = 'report' | 'evidence' | 'leads' | 'search' | 'flow';
export const LENSES: { id: Lens; label: string }[] = [
  { id: 'report', label: 'Report' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'leads', label: 'Leads' },
  { id: 'search', label: 'Search' },
  { id: 'flow', label: 'Search flow' },
];
export const isLens = (v: string | null | undefined): v is Lens => LENSES.some((l) => l.id === v);

type Props = {
  run: Research;
  changes: Changes;
  onChange: (run: Research) => void; // the run as it is after what the person did
  view: Lens;
  onView: (view: Lens) => void;
  onSeed: (seed: Seed) => void; // "Find items for this lead": the search opens with the lead's text
  lenses: Record<Lens, ReactNode>; // what each view shows (built by the page, which owns the components)
  onCancel: () => void;
};

export function ResearchWorkspace({ run, changes, onChange, view, onView, onSeed, lenses, onCancel }: Props) {
  const session = run.session;
  const waiting = run.status === 'waiting' && !!session;
  const live = run.status === 'queued' || run.status === 'working';
  const canSteer = waiting && session.mayAct && session.canContinue;
  const atReading = isReadingWait(run); // before the first round: the person confirms or corrects how the question was read
  const next = run.round + 1;
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const panes = usePanes();
  const { mode, changeMode } = panes;
  const thread = threadOf(run);
  const end = useRef<HTMLDivElement>(null);
  const lastCount = useRef(thread.length);
  useEffect(() => {
    // A message came in (a round ended, a lead was added): keep the newest in sight.
    if (thread.length !== lastCount.current) end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    lastCount.current = thread.length;
  }, [thread.length]);

  async function act(fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    try {
      const done = await changes.run(fn);
      if (done === undefined) return false;
      onChange(await researchApi.run(run.id));
      return true;
    } finally {
      setBusy(false);
    }
  }
  const send = (body: Parameters<typeof researchApi.command>[1]) => act(() => researchApi.command(run.id, body));
  const choose = (lead: string, choice: LeadChoice) =>
    act(() => researchApi.command(run.id, { kind: 'lead_choice', lead, choice }));
  // A check holds its findings until the person uses or discards them: that is done in the leads.
  const check = async (lead: string) => {
    if (await act(() => researchApi.check(run.id, lead))) onView('report'); // what it finds arrives in the draft as a proposed block
  };
  // An agent sent to find something out, in the person's words: one searcher, the same as "Check now", whose findings wait for the person to decide.
  const undecidedCheck = !!session?.checks.some((c) => c.decision === null && c.status !== 'failed');
  async function dispatch() {
    if (await act(() => researchApi.dispatch(run.id, text.trim()))) setText('');
  }
  const decide = (id: number, decision: 'use' | 'discard', as?: 'agent' | 'leads' | 'both') =>
    act(() => researchApi.decide(run.id, id, decision, as));
  const useAnswer = (question: number) => act(() => researchApi.useAnswer(run.id, question));
  // A question about what the run holds: answered by the worker in a few seconds, without a new search.
  const asking = (run.questions ?? []).some((q) => q.status === 'queued' || q.status === 'working');
  async function ask() {
    if (await act(() => researchApi.ask(run.id, text.trim()))) setText('');
  }
  async function startFromReading() {
    const reply = text.trim();
    if (await send(reply ? { kind: 'continue', reply } : { kind: 'continue' })) setText('');
  }
  async function addLead() {
    if (await act(() => researchApi.addLead(run.id, { text: text.trim() }))) setText('');
  }
  const lines = session ? roundList(run, session) : [];
  const sentence = roundSentence(next, lines);
  const open = session ? openLeads(run, session) : [];
  const evidenceCount = session
    ? session.evidence.items.length + session.evidence.web.length + session.evidence.talk.length
    : null;

  // While a session has no report the leads are at the end of the draft (DraftEditor), so they have no tab of their own.
  const tabs = LENSES.filter((l) => l.id !== 'leads' || !session || !!run.report);
  const shown: Lens = tabs.some((l) => l.id === view) ? view : 'report';

  return (
    <div {...panes.rootProps}>
      <div className="st-ws-lens">
        <div className="st-ws-seg" role="tablist" aria-label="Views of this run">
          {tabs.map((l) => (
            <button
              key={l.id}
              type="button"
              role="tab"
              id={`ws-tab-${l.id}`}
              aria-selected={shown === l.id}
              aria-controls={`ws-panel-${l.id}`}
              className={shown === l.id ? 'on' : undefined}
              onClick={() => onView(l.id)}
            >
              {l.id === 'report' && !run.report && session ? 'Draft' : l.label}
              {l.id === 'evidence' && evidenceCount !== null && ` · ${evidenceCount}`}
              {l.id === 'leads' && waiting && ` · ${open.length}`}
            </button>
          ))}
          <Link href="/research/tools" className="st-ws-seg-link">
            Tools ↗
          </Link>
          <button
            type="button"
            className="st-ws-fit"
            title={mode === 'views' ? 'Show the conversation again' : 'Give the views the whole width'}
            onClick={() => changeMode(mode === 'views' ? 'split' : 'views')}
          >
            {mode === 'views' ? 'Show conversation' : 'Expand'}
          </button>
        </div>
        {LENSES.map((l) => (
          <div
            key={l.id}
            role="tabpanel"
            id={`ws-panel-${l.id}`}
            aria-labelledby={`ws-tab-${l.id}`}
            className="st-ws-panel"
            hidden={shown !== l.id}
          >
            {lenses[l.id]}
          </div>
        ))}
      </div>

      {panes.handle}

      <section className="st-ws-chat" aria-label="Conversation">
        <div className="st-ws-chat-head">
          <span className="st-sub">Conversation</span>
          <button
            type="button"
            className="st-ws-fit"
            title={mode === 'chat' ? 'Show the views again' : 'Give the conversation the whole width'}
            onClick={() => changeMode(mode === 'chat' ? 'split' : 'chat')}
          >
            {mode === 'chat' ? 'Show views' : 'Expand'}
          </button>
        </div>
        <div className="st-ws-thread">
          {thread.map((m, i) => (
            <Message
              key={i}
              m={m}
              run={run}
              canSteer={canSteer}
              busy={busy}
              onView={onView}
              onChoose={choose}
              onCheck={check}
              onDecide={decide}
              onUseAnswer={useAnswer}
              onFind={(lead) => {
                onSeed({ text: lead.text.slice(0, 300), n: Date.now() });
                onView('search');
              }}
            />
          ))}
          {live && (
            <div className="st-msg agent st-msg-live">
              <p className="mono muted">
                {run.status === 'queued'
                  ? 'Waiting for a worker…'
                  : run.mode === 'supervised'
                    ? `Round ${next} is running…`
                    : 'The agent is working…'}{' '}
                <button type="button" className="link" onClick={onCancel}>
                  cancel
                </button>
              </p>
              {run.mode === 'supervised' && (
                <p className="muted st-hint">The session stops after this round and waits for you.</p>
              )}
            </div>
          )}
          <div ref={end} />
        </div>

        <div className="st-ws-composer">
          {atReading && session?.mayAct && (
            <>
              <label htmlFor="ws-reading" className="muted st-hint">
                Is this what you meant? Correct it or answer here, or leave it empty to confirm. Nothing has been
                searched yet.
              </label>
              <textarea
                id="ws-reading"
                rows={2}
                value={text}
                maxLength={1000}
                disabled={busy}
                placeholder="For example: the storm in Paraguay, not El Niño in general"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void startFromReading();
                }}
              />
              <div className="st-ws-buttons">
                <span className="st-ws-spacer" />
                <button type="button" className="st-btn dark" disabled={busy} onClick={() => void startFromReading()}>
                  {text.trim() ? 'Start with my correction' : 'Yes, start the research'}
                </button>
              </div>
            </>
          )}
          {!atReading && waiting && session.mayAct && session.canContinue && (
            <>
              <label htmlFor="ws-text" className="muted st-hint">
                Tell the agent what to look into next. It becomes a lead for round {next}.
              </label>
              <textarea
                id="ws-text"
                rows={2}
                value={text}
                maxLength={500}
                disabled={busy}
                placeholder="For example: go deeper on the Belgian statements"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim().length >= 5) void addLead();
                }}
              />
              <p className="muted st-hint st-ws-sentence">
                Round {next}: {sentence.endsWith('.') ? sentence : `${sentence}.`}
                {lines.some((l) => l.by === 'agent') && ' Leads you leave alone are followed.'}
              </p>
              <div className="st-ws-buttons">
                <button
                  type="button"
                  className="st-btn"
                  disabled={busy || text.trim().length < 5}
                  onClick={() => void addLead()}
                >
                  Add as a lead
                </button>
                <button
                  type="button"
                  className="st-btn outline"
                  disabled={busy || asking || text.trim().length < 5}
                  title="Ask about what this run has found so far. Nothing is searched again."
                  onClick={() => void ask()}
                >
                  Ask a question
                </button>
                <button
                  type="button"
                  className="st-btn outline"
                  disabled={busy || undecidedCheck || text.trim().length < 5}
                  title={
                    undecidedCheck
                      ? 'Use or discard what the last agent found first.'
                      : 'Send an agent to look into this now, without starting the round. You decide what to do with what it finds.'
                  }
                  onClick={() => void dispatch()}
                >
                  Send an agent
                </button>
                <span className="st-ws-spacer" />
                <button
                  type="button"
                  className="st-btn outline"
                  disabled={busy}
                  onClick={() => void send({ kind: 'write_report' })}
                >
                  Write the report now
                </button>
                <button
                  type="button"
                  className="st-btn dark"
                  disabled={busy}
                  onClick={() => void send({ kind: 'continue' })}
                >
                  {run.error ? `Run round ${next} again` : `Start round ${next}`}
                </button>
              </div>
            </>
          )}
          {waiting && session.mayAct && !session.canContinue && (
            <>
              <p className="muted st-hint">No round is left. The report is written from what the agent has found.</p>
              <div className="st-ws-buttons">
                <span className="st-ws-spacer" />
                <button
                  type="button"
                  className="st-btn blue"
                  disabled={busy}
                  onClick={() => void send({ kind: 'write_report' })}
                >
                  Write the report now
                </button>
              </div>
            </>
          )}
          {waiting && !session.mayAct && (
            <p className="muted st-hint">
              Only {run.createdByName ?? 'the person who asked'} or an administrator can steer this session. You can
              read it.
            </p>
          )}
          {run.status === 'done' && run.mayEdit && (
            <>
              <label htmlFor="ws-ask" className="muted st-hint">
                Ask about what this run found. It answers from the report and the sources, without searching again.
              </label>
              <textarea
                id="ws-ask"
                rows={2}
                value={text}
                maxLength={500}
                disabled={busy}
                placeholder="For example: which of these claims rests on a single source?"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim().length >= 5 && !asking) void ask();
                }}
              />
              <div className="st-ws-buttons">
                <button
                  type="button"
                  className="st-btn"
                  disabled={busy || asking || text.trim().length < 5}
                  onClick={() => void ask()}
                >
                  Ask a question
                </button>
              </div>
            </>
          )}
          {!waiting && !live && (
            <p className="muted st-hint">
              This run is finished. <Link href="/research">Ask a new question</Link>
              {run.status === 'done' && run.mayEdit ? ' to search again.' : ''}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

// One message of the conversation. The agent's are on the left of the thread, the person's on the right.
function Message({
  m,
  run,
  canSteer,
  busy,
  onView,
  onChoose,
  onCheck,
  onDecide,
  onUseAnswer,
  onFind,
}: {
  m: ThreadMessage;
  run: Research;
  canSteer: boolean;
  busy: boolean;
  onView: (v: Lens) => void;
  onChoose: (lead: string, choice: LeadChoice) => void;
  onCheck: (lead: string) => void;
  onDecide: (check: number, decision: 'use' | 'discard', as?: 'agent' | 'leads' | 'both') => void;
  onUseAnswer: (question: number) => void;
  onFind: (lead: ResearchLead) => void;
}) {
  const session = run.session;
  if (m.kind === 'question')
    return (
      <div className="st-msg me">
        <p>{m.text}</p>
      </div>
    );
  if (m.kind === 'reading')
    return (
      <>
        <div className="st-msg agent">
          <p className="st-msg-tag">How the question is read</p>
          <p>{m.text}</p>
          {m.questions.length > 0 && (
            <ul>
              {m.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          )}
          {m.waiting && <p className="muted st-hint">Waiting for you to confirm or correct it, below.</p>}
          {!m.waiting && m.asked && !m.reply && <p className="muted st-hint">You confirmed it.</p>}
        </div>
        {m.reply && (
          <div className="st-msg me">
            <p>{m.reply}</p>
          </div>
        )}
      </>
    );
  if (m.kind === 'lead')
    return (
      <div className="st-msg me">
        <p className="st-msg-tag">Lead you added</p>
        <p>{plainText(m.lead.text)}</p>
      </div>
    );
  if (m.kind === 'sent') {
    const c = m.check;
    const mayDecide = run.status === 'waiting' && !!session?.mayAct;
    const open = c.status === 'done' && c.decision === null;
    const hasPoints = !!c.findings && /worth following:/i.test(c.findings);
    const fresh = c.found.items.length + c.found.web.length + c.found.talk.length;
    return (
      <>
        <div className="st-msg me">
          <p className="st-msg-tag">You sent an agent to find out</p>
          <p>{c.question}</p>
        </div>
        <div className="st-msg agent">
          {(c.status === 'queued' || c.status === 'working') && (
            <>
              <p className="mono muted">{c.status === 'queued' ? 'Waiting for the research worker…' : 'Looking…'}</p>
              {c.calls.length > 0 && (
                <ul className="st-msg-calls">
                  {c.calls.map((call, i) => (
                    <li key={i} className="mono">
                      {TOOL_LABEL[call.name] ?? call.name}: “{call.query}”{' '}
                      <span className="muted">
                        →{' '}
                        {foundText(
                          call.name,
                          Array.from({ length: call.found }, () => ''),
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {c.status === 'failed' && (
            <p className="muted">It could not find that out: {c.error ?? 'no reason was kept'}.</p>
          )}
          {c.status === 'done' && c.decision === 'discard' && <p className="muted">You discarded what it found.</p>}
          {c.status === 'done' && c.decision !== 'discard' && c.findings && (
            <>
              <AnswerText text={c.findings} run={run} extra={c.found} />
              {open && (
                <p className="muted st-hint">
                  {fresh > 0
                    ? `${f.plural(fresh, 'new source')} found, held until you decide.`
                    : 'It found no new source.'}{' '}
                  Its findings are not in the report or in the next round unless you use them.
                </p>
              )}
              {open && mayDecide && (
                <div className="st-msg-chips">
                  <button
                    type="button"
                    className="st-chip"
                    disabled={busy}
                    onClick={() => onDecide(c.id, 'use', 'agent')}
                  >
                    Give to the main agent
                  </button>
                  <button
                    type="button"
                    className="st-chip"
                    disabled={busy || !hasPoints}
                    title={
                      hasPoints
                        ? 'Each “Worth following” point becomes a lead for the next round'
                        : 'It listed no open point to follow'
                    }
                    onClick={() => onDecide(c.id, 'use', 'leads')}
                  >
                    Turn its open points into leads
                  </button>
                  <button
                    type="button"
                    className="st-chip"
                    disabled={busy || !hasPoints}
                    onClick={() => onDecide(c.id, 'use', 'both')}
                  >
                    Both
                  </button>
                  <button type="button" className="st-chip" disabled={busy} onClick={() => onDecide(c.id, 'discard')}>
                    Discard
                  </button>
                </div>
              )}
              {c.decision === 'use' && (
                <p className="muted st-hint">
                  ✓{' '}
                  {c.usedAs === 'leads'
                    ? `Its open points are leads for round ${run.round + 1}.`
                    : c.usedAs === 'both'
                      ? `Given to the main agent, and its open points are leads for round ${run.round + 1}.`
                      : `Given to the main agent: round ${run.round + 1} knows what it found.`}
                </p>
              )}
            </>
          )}
        </div>
      </>
    );
  }
  if (m.kind === 'qa') {
    const q = m.question;
    return (
      <>
        <div className="st-msg me">
          <p className="st-msg-tag">
            Your question{q.askedBy && run.createdByName !== q.askedBy ? ` · ${q.askedBy}` : ''}
          </p>
          <p>{q.question}</p>
        </div>
        <div className="st-msg agent">
          {q.status === 'done' && q.answer ? (
            <>
              <AnswerText text={q.answer} run={run} />
              {q.removed > 0 && (
                <p className="muted st-hint">
                  {f.plural(q.removed, 'citation')} of sources this run never found {q.removed === 1 ? 'was' : 'were'}{' '}
                  taken out of this answer.
                </p>
              )}
              <p className="muted st-hint">Answered from what this run found: nothing was searched again.</p>
              {q.used ? (
                <p className="muted st-hint">✓ Given to the main agent: it takes this answer into account.</p>
              ) : (
                run.status === 'waiting' &&
                !!session?.mayAct && (
                  <div className="st-msg-chips">
                    <button
                      type="button"
                      className="st-chip"
                      disabled={busy}
                      title="The main agent reads this question and its answer before the next round, or before it writes the report"
                      onClick={() => onUseAnswer(q.id)}
                    >
                      Use in the next round
                    </button>
                  </div>
                )
              )}
            </>
          ) : q.status === 'failed' ? (
            <p className="muted">I could not answer that: {q.error ?? 'something went wrong'}. You can ask again.</p>
          ) : (
            <p className="mono muted">Answering…</p>
          )}
        </div>
      </>
    );
  }
  if (m.kind === 'report')
    return (
      <div className="st-msg agent">
        <p className="st-msg-tag">Final report written</p>
        <p>{m.text}</p>
        <button type="button" className="link" onClick={() => onView('report')}>
          Open the report
        </button>
      </div>
    );
  // a round
  const current = session && m.round === run.round && run.status === 'waiting';
  return (
    <div className="st-msg agent">
      <p className="mono muted st-msg-head">
        Round {m.round} ·{' '}
        <button type="button" className="link" onClick={() => onView('flow')}>
          {f.plural(m.searches, 'search', 'searches')}
        </button>
        {m.calls > 0 && ` · ${f.plural(m.calls, 'tool call')}`}
        {m.running && ' · working…'}
      </p>
      {m.plan && <p className="muted st-msg-plan">{m.plan}</p>}
      {/* The agent's working draft after the round. It is read on the left while the person has no draft of their own; once they have one, the left shows
          theirs, so the agent's is read here in full. */}
      {m.text &&
        (session && session.draft === null && !run.report ? (
          <p>
            {firstParagraph(m.text) ?? plainText(m.text).slice(0, 400)}{' '}
            <button type="button" className="link" onClick={() => onView('report')}>
              Open the draft
            </button>
          </p>
        ) : (
          <AnswerText text={m.text} run={run} />
        ))}
      {m.notes.map((n) => (
        <p key={n} className="muted st-hint">
          {n}
        </p>
      ))}
      {m.leads.length > 0 && (
        <p className="muted st-msg-lead-head">I could not check {m.leads.length === 1 ? 'this' : 'these'}:</p>
      )}
      {m.leads.map((l) => {
        const choice = session ? choiceOf(session, l.id) : 'follow';
        return (
          <div key={l.id} className={`st-msg-lead${current && choice === 'drop' ? ' dropped' : ''}`}>
            <p>{plainText(l.text)}</p>
            {current && canSteer ? (
              <div className="st-msg-chips">
                {(['follow', 'drop'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`st-chip${choice === c || (c === 'follow' && choice === 'agent') ? ' on' : ''}`}
                    aria-pressed={choice === c}
                    disabled={busy}
                    onClick={() => onChoose(l.id, c)}
                  >
                    {c === 'follow' ? 'Follow' : 'Drop'}
                  </button>
                ))}
                <button type="button" className="st-chip" disabled={busy} onClick={() => onCheck(l.id)}>
                  Check now
                </button>
                <button type="button" className="st-chip" onClick={() => onFind(l)}>
                  Find items
                </button>
              </div>
            ) : (
              session && <p className="muted st-hint">{leadOutcome(session, l)}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

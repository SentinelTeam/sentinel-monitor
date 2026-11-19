'use client';
// The workspace of a research run (docs/designs/research-workspace.md): the views of the run on the left (the report, the evidence, the leads, the
// search, the search flow: each is a component the classic page has too), and on the right the conversation, drawn from what is stored
// (threadOf in research.ts) with the box to tell the agent what to do next. The classic page stays one switch away.
import Link from 'next/link';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { Research, ResearchLead } from '../../api/contract';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';
import * as f from '../lib/format';
import type { Seed } from './SessionWaiting';
import {
  choiceOf,
  leadOutcome,
  openLeads,
  plainText,
  roundList,
  roundSentence,
  threadOf,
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

// The two sides can be pulled apart or one can take the whole width: `split` (both, the handle between them is dragged), `views` or `chat`.
// Kept in the browser, so the next run opens as it was left.
type Mode = 'split' | 'views' | 'chat';
const DEFAULT_CHAT = 460; // the conversation's width, in px
const MIN_CHAT = 300;
const MIN_VIEWS = 320;
const STEP = 24; // px a key press moves the handle
const KEPT = 'research.workspace';

export function ResearchWorkspace({ run, changes, onChange, view, onView, onSeed, lenses, onCancel }: Props) {
  const session = run.session;
  const waiting = run.status === 'waiting' && !!session;
  const live = run.status === 'queued' || run.status === 'working';
  const canSteer = waiting && session.mayAct && session.canContinue;
  const next = run.round + 1;
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<Mode>('split');
  const [chatPx, setChatPx] = useState(DEFAULT_CHAT);
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const px = useRef(DEFAULT_CHAT); // the width now, for the handlers that run before a render
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(KEPT) ?? 'null') as { mode?: string; chatPx?: number } | null;
      if (kept?.mode === 'split' || kept?.mode === 'views' || kept?.mode === 'chat') setMode(kept.mode);
      if (typeof kept?.chatPx === 'number' && Number.isFinite(kept.chatPx)) {
        px.current = Math.max(MIN_CHAT, Math.min(kept.chatPx, 2000));
        setChatPx(px.current);
      }
    } catch {
      /* nothing kept, or it can not be read: the defaults do */
    }
  }, []);
  const keep = (m: Mode, width: number) => {
    try {
      window.localStorage.setItem(KEPT, JSON.stringify({ mode: m, chatPx: width }));
    } catch {
      /* not kept */
    }
  };
  const changeMode = (m: Mode) => {
    setMode(m);
    keep(m, px.current);
  };
  // The width of the conversation, between its smallest and what leaves the views their smallest.
  const setWidth = (width: number) => {
    const total = box.current?.getBoundingClientRect().width ?? 1200;
    px.current = Math.round(Math.max(MIN_CHAT, Math.min(width, Math.max(MIN_CHAT, total - MIN_VIEWS - 20))));
    setChatPx(px.current);
  };
  const onHandleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // The handle is on the left of the conversation: left makes it wider, right narrower.
    if (e.key === 'ArrowLeft') setWidth(px.current + STEP);
    else if (e.key === 'ArrowRight') setWidth(px.current - STEP);
    else if (e.key === 'Enter' || e.key === 'Home') setWidth(DEFAULT_CHAT);
    else return;
    e.preventDefault();
    keep(mode, px.current);
  };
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
    if (await act(() => researchApi.check(run.id, lead))) onView('leads');
  };
  async function addLead() {
    if (await act(() => researchApi.addLead(run.id, { text: text.trim() }))) setText('');
  }
  const lines = session ? roundList(run, session) : [];
  const sentence = roundSentence(next, lines);
  const open = session ? openLeads(run, session) : [];
  const evidenceCount = session
    ? session.evidence.items.length + session.evidence.web.length + session.evidence.talk.length
    : null;

  return (
    <div
      ref={box}
      className={`st-ws st-ws-m-${mode}${dragging ? ' dragging' : ''}`}
      style={{ '--chat-w': `${chatPx}px` } as CSSProperties}
    >
      <div className="st-ws-lens">
        <div className="st-ws-seg" role="tablist" aria-label="Views of this run">
          {LENSES.map((l) => (
            <button
              key={l.id}
              type="button"
              role="tab"
              id={`ws-tab-${l.id}`}
              aria-selected={view === l.id}
              aria-controls={`ws-panel-${l.id}`}
              className={view === l.id ? 'on' : undefined}
              onClick={() => onView(l.id)}
            >
              {l.label}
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
            hidden={view !== l.id}
          >
            {lenses[l.id]}
          </div>
        ))}
      </div>

      {mode === 'split' && (
        <div
          className="st-ws-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the views and the conversation. Arrow keys move it, Enter resets it."
          aria-valuemin={MIN_CHAT}
          aria-valuenow={chatPx}
          tabIndex={0}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
          }}
          onPointerMove={(e) => {
            if (!dragging || !box.current) return;
            setWidth(box.current.getBoundingClientRect().right - e.clientX - 10);
          }}
          onPointerUp={() => {
            setDragging(false);
            keep(mode, px.current);
          }}
          onPointerCancel={() => setDragging(false)}
          onDoubleClick={() => {
            setWidth(DEFAULT_CHAT);
            keep(mode, DEFAULT_CHAT);
          }}
          onKeyDown={onHandleKey}
        />
      )}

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
          {waiting && session.mayAct && session.canContinue && (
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
          {!waiting && !live && (
            <p className="muted st-hint">
              This run is finished. <Link href="/research">Ask a new question</Link>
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
  onFind,
}: {
  m: ThreadMessage;
  run: Research;
  canSteer: boolean;
  busy: boolean;
  onView: (v: Lens) => void;
  onChoose: (lead: string, choice: LeadChoice) => void;
  onCheck: (lead: string) => void;
  onFind: (lead: ResearchLead) => void;
}) {
  const session = run.session;
  if (m.kind === 'question')
    return (
      <div className="st-msg me">
        <p>{m.text}</p>
      </div>
    );
  if (m.kind === 'lead')
    return (
      <div className="st-msg me">
        <p className="st-msg-tag">Lead you added</p>
        <p>{plainText(m.lead.text)}</p>
      </div>
    );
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
      {m.summary && (
        <p>
          {m.summary}{' '}
          <button type="button" className="link" onClick={() => onView('report')}>
            {run.report ? 'Open the report' : 'Open the report so far'}
          </button>
        </p>
      )}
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

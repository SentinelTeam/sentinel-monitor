'use client';
// A supervised research session that has finished a round and waits (docs/designs/research-session.md): the leads to decide and the search by
// hand on the left, the evidence beside them, and under them a box, "Next round", that says what the next round will do and has the buttons.
// A choice is a command to the API; nothing runs until the person starts the round.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Research, ResearchSearchResult, ResearchSession } from '../../api/schemas';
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

// Which part of the session to show: all of it (the classic page), or one view of the workspace (ResearchWorkspace.tsx).
export type Part = 'all' | 'leads' | 'search' | 'evidence';
export type Seed = { text: string; n: number };

type Props = {
  run: Research;
  session: ResearchSession;
  changes: Changes;
  onChange: (run: Research) => void; // the run as it is after what the person did
  part?: Part;
  seed?: Seed | null; // the workspace sends the text of a lead to the search; alone, the page keeps it itself
  onSeed?: (seed: Seed) => void;
};

export function SessionWaiting({ run, session, changes, onChange, part = 'all', seed: seedIn, onSeed }: Props) {
  const [busy, setBusy] = useState(false);
  // "Find items for this lead" fills the search with the lead's text; `n` makes the same lead work twice.
  const [seedOwn, setSeedOwn] = useState<Seed | null>(null);
  const seed = seedIn !== undefined ? seedIn : seedOwn;
  const setSeed = onSeed ?? setSeedOwn;
  const showLeads = part === 'all' || part === 'leads';
  const showSearch = part === 'all' || part === 'search';
  const showEvidence = part === 'all' || part === 'evidence';
  const showNext = part === 'all';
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
  // What the person must decide first, in words: a check of a lead, or an agent they sent out.
  const blocking = undecided ? (undecided.lead ? `the check on ${undecided.lead}` : 'the agent you sent') : null;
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
    <div className={`st-sess-a${part === 'all' ? '' : ` st-lens st-lens-${part}`}`}>
      <div className="st-sess-main">
        {showLeads && notice && <p className="st-sess-banner warn">{notice}</p>}
        {showLeads && run.error && (
          <p className="st-sess-banner err">
            Round {next} failed: {run.error}. Your choices are kept, and so is everything earlier rounds found.
          </p>
        )}
        {showLeads && !may && (
          <p className="st-sess-banner">
            Only {run.createdByName ?? 'the person who asked'} or an administrator can steer this session. You can read
            it.
          </p>
        )}

        <details className="st-more st-data" open>
          <summary className="st-sub">Data</summary>
          <div className="st-sess-grid">
            {(showLeads || showSearch) && (
              <div className="st-sess-left">
                <details className="st-more st-leads" open>
                  <summary className="st-sub">
                    Leads · {open.length} <span className="muted st-hint">what the agent saw but could not check</span>
                  </summary>
                  {showLeads && open.length === 0 && (
                    <p className="muted st-hint">Nothing to decide. Write the report now, or stop here.</p>
                  )}
                  {(showLeads ? open : []).map((lead) => {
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
                          <p className="st-hint">
                            <button
                              type="button"
                              className="st-btn"
                              onClick={() => setSeed({ text: lead.text.slice(0, 300), n: Date.now() })}
                              title="Searches our items for this lead's text. You can then add what you find to the evidence, and to this lead."
                            >
                              Find items for this lead
                            </button>
                          </p>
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
                                blockedBy={undecided && undecided.lead !== lead.id ? blocking : null}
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
                            blockedBy={undecided && undecided.lead !== lead.id ? blocking : null}
                            busy={busy}
                            next={next}
                            onDecide={(id, d) => void decide(id, d)}
                          />
                        )}
                      </div>
                    );
                  })}
                  {canSteer && showSearch && (
                    <SearchByHand
                      runId={run.id}
                      seed={seed}
                      have={new Set(session.evidence.items.map((i) => i.key))}
                      busy={busy}
                      changes={changes}
                      onAddItem={async (ref) => {
                        setBusy(true);
                        try {
                          const done = await changes.run(() => researchApi.addItems(run.id, [ref]));
                          if (done === undefined) return false;
                          onChange(await researchApi.run(run.id));
                          return true;
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  )}
                  {canSteer && showLeads && (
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
                  {showLeads && !session.canContinue && open.length > 0 && (
                    <p className="muted st-hint">
                      This is the last round allowed (rounds or money are used up). The leads above that would change
                      the answer are listed under “What is not known” in the report.
                    </p>
                  )}

                  {showLeads && earlier.length > 0 && (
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
            )}
            {showEvidence && (
              <div className="st-sess-side">
                <Evidence
                  session={session}
                  leads={canSteer ? open : []}
                  canStar={may}
                  onStar={async (key, starred) => {
                    setBusy(true);
                    try {
                      const done = await changes.run(() => researchApi.star(run.id, key, starred));
                      if (done !== undefined) onChange(await researchApi.run(run.id));
                    } finally {
                      setBusy(false);
                    }
                  }}
                  busy={busy}
                  onAttach={async (lead, key) => {
                    setBusy(true);
                    try {
                      const done = await changes.run(() => researchApi.addLeadItems(run.id, lead, [key]));
                      if (done !== undefined) onChange(await researchApi.run(run.id));
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </div>
            )}
          </div>
        </details>
        {showNext && (
          <>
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
          </>
        )}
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
          ? `Use or discard ${blockedBy} first`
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
      {blockedBy && !running && !pending && <span className="muted st-hint"> Use or discard {blockedBy} first.</span>}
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
function Evidence({
  session,
  leads,
  canStar,
  onStar,
  busy,
  onAttach,
}: {
  session: ResearchSession;
  canStar: boolean; // the person may steer: the star is a button, and not only a mark
  onStar: (key: string, starred: boolean) => Promise<void>;
  leads: { id: string; text: string }[]; // the open leads an item may be attached to (none when the person may not steer)
  busy: boolean;
  onAttach: (lead: string, key: string) => Promise<void>;
}) {
  const { items, web, talk } = session.evidence;
  const starred = new Set(session.starred);
  // The star: the agent is told to weigh a starred source, and the report must account for it.
  const star = (key: string) => (
    <button
      type="button"
      className={`st-star${starred.has(key) ? ' on' : ''}`}
      aria-pressed={starred.has(key)}
      aria-label={starred.has(key) ? 'Remove the star' : 'Star this source'}
      title={
        starred.has(key)
          ? 'Starred: the agent will weigh it and the report must account for it. Click to remove.'
          : 'Star it if it matters: the agent will be told to weigh it, and the report must account for it.'
      }
      disabled={busy || !canStar}
      onClick={() => void onStar(key, !starred.has(key))}
    >
      {starred.has(key) ? '★' : '☆'}
    </button>
  );
  // What an item is attached to, and the way to attach it to another lead.
  const onLeads = (key: string) => {
    const ids = session.leads.filter((l) => l.keys.includes(key)).map((l) => l.id);
    return ids.length ? ` · on ${ids.join(', ')}` : '';
  };
  const attach = (key: string) =>
    leads.length > 0 && (
      <select
        className="st-ev-attach"
        aria-label="Add to a lead"
        disabled={busy}
        value=""
        onChange={(e) => e.target.value && void onAttach(e.target.value, key)}
      >
        <option value="">Add to a lead…</option>
        {leads
          .filter((l) => !session.leads.find((x) => x.id === l.id)?.keys.includes(key))
          .map((l) => (
            <option key={l.id} value={l.id}>
              {l.id} · {l.text.length > 60 ? l.text.slice(0, 60) + '…' : l.text}
            </option>
          ))}
      </select>
    );
  const total = items.length + web.length + talk.length;
  if (total === 0) return null;
  return (
    <details className="st-more st-evidence" open>
      <summary className="st-sub st-sess-evhead">
        Evidence · {total} shown to the model{starred.size > 0 && ` · ${starred.size} starred`}
      </summary>
      {items.length > 0 && (
        <details className="st-ev-group" open>
          <summary className="st-ev-head">Our items · {items.length}</summary>
          {items.map((i) => (
            <div key={i.key} id={`m-${i.key}`} className="st-ev-row">
              <span className="st-ev-main">
                {star(i.key)}
                <Linked url={i.url}>{i.title ?? i.summary.slice(0, 120)}</Linked>
              </span>
              <span className="muted st-hint">
                {i.source} · {f.dayMonth(i.publishedAt)}
                {onLeads(i.key)}
              </span>
              {!!i.title && <Snippet text={i.summary} />}
              {attach(i.key)}
            </div>
          ))}
        </details>
      )}
      {web.length > 0 && (
        <details className="st-ev-group" open>
          <summary className="st-ev-head">The web · {web.length}</summary>
          {web.map((w) => (
            <div key={w.key} id={`m-${w.key}`} className="st-ev-row">
              <span className="st-ev-main">
                {star(w.key)}
                <Linked url={w.url}>{w.title}</Linked>
              </span>
              <span className="muted st-hint">
                {w.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}
                {onLeads(w.key)}
              </span>
              <Snippet text={w.description} />
              {attach(w.key)}
            </div>
          ))}
        </details>
      )}
      {talk.length > 0 && (
        <details className="st-ev-group" open>
          <summary className="st-ev-head">Discussions · {talk.length}</summary>
          <p className="muted st-hint">What people wrote. The report cites them only under “What people are saying”.</p>
          {talk.map((t) => (
            <div key={t.key} id={`m-${t.key}`} className="st-ev-row">
              <span className="st-ev-main">
                {star(t.key)}
                <Linked url={t.url}>{t.title ?? t.text.slice(0, 140)}</Linked>
              </span>
              <span className="muted st-hint">
                {KIND_LABEL[t.kind] ?? 'post'} · {t.source} · {f.dayMonth(t.publishedAt)}
                {onLeads(t.key)}
              </span>
              {(!!t.title || t.text.length > 140) && <Snippet text={t.text} />}
              {attach(t.key)}
            </div>
          ))}
        </details>
      )}
    </details>
  );
}

// What a source says, under its title: three lines, and the rest on a click. A summary is a model's; a post is as written.
function Snippet({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 240;
  if (!text.trim()) return null;
  return (
    <>
      <p className={`st-snip${long && !open ? ' clamp' : ''}`}>{text}</p>
      {long && (
        <button type="button" className="st-snip-more" onClick={() => setOpen((o) => !o)}>
          {open ? 'less' : 'more'}
        </button>
      )}
    </>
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

type SearchMode = 'both' | 'words' | 'meaning';
type SearchParams = { query: string; source: 'items' | 'discussions'; mode: SearchMode; days?: number };
const WIDER = [30, 90]; // how far back a search can be widened to, besides the session's own window

// A search by hand over our own data. Our items are searched as the person types; a result can be brought into the evidence, and from the
// evidence an item is attached to a lead (so a lead may rest on several items).
function SearchByHand({
  runId,
  seed,
  have,
  busy,
  changes,
  onAddItem,
}: {
  runId: number;
  seed: { text: string; n: number } | null; // a text to search for, sent from a lead
  have: Set<string>; // the keys of the items the session already has
  busy: boolean;
  changes: Changes;
  onAddItem: (ref: string) => Promise<boolean>;
}) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<'items' | 'discussions'>('items');
  const [mode, setMode] = useState<SearchMode>('both');
  const [results, setResults] = useState<ResearchSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(true);
  const [wide, setWide] = useState<number | null>(null); // a wider window the person asked for
  const box = useRef<HTMLDetailsElement>(null);
  // One search at a time, in the order asked: a slow one must not overwrite what a later one found, or the server's copy of the latest results
  // (which an item is attached from) would not be the one on the screen.
  const running = useRef(false);
  const wanted = useRef<SearchParams | null>(null);
  async function run(p: SearchParams) {
    wanted.current = p;
    if (running.current) return;
    running.current = true;
    setSearching(true);
    try {
      while (wanted.current) {
        const q = wanted.current;
        wanted.current = null;
        // Our items, searched while typing, in two steps: the words alone first (no vector to compute: results in about a second), then
        // the words and the meaning together, which replace them. Each step is what the server keeps as the latest results.
        const steps: SearchMode[] = q.source === 'items' && q.mode === 'both' ? ['words', 'both'] : [q.mode];
        for (const [i, m] of steps.entries()) {
          const r = await changes.run(() => researchApi.search(runId, q.query, q.source, m, q.days));
          if (r === undefined || wanted.current) break;
          setResults(r);
          if (i === 0) setAdded(new Set());
        }
      }
    } finally {
      running.current = false;
      setSearching(false);
    }
  }
  // Our items: search while typing, a moment after the last key. Discussions can take half a minute, so they wait for the button.
  useEffect(() => {
    const q = query.trim();
    if (source !== 'items' || q.length < 3) return;
    const t = setTimeout(() => void run({ query: q, source, mode, days: wide ?? undefined }), 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, source, mode]);
  // A lead sent its text: search for it, and bring the search into view.
  useEffect(() => {
    if (!seed) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a lead sent a text to search for: the box is filled when it arrives (a new `seed.n` each time)
    setSource('items');
    setQuery(seed.text);
    setOpen(true);
    box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.n]);
  function widen(d: number) {
    setWide(d);
    if (query.trim().length >= 3) void run({ query: query.trim(), source, mode, days: d });
  }
  const shown = results ? results.items.length + results.talk.length : 0;
  const add = (ref: string, already: boolean) =>
    already || added.has(ref) ? (
      <span className="muted st-hint">In the evidence</span>
    ) : (
      <button
        type="button"
        className="st-btn"
        disabled={busy || searching}
        title="Adds it to the evidence below, and tells the agent about it in the next round. Then you can attach it to a lead."
        onClick={async () => {
          if (await onAddItem(ref)) setAdded((a) => new Set(a).add(ref));
        }}
      >
        Make this an item
      </button>
    );
  return (
    <details ref={box} className="st-more st-addlead" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="st-sub">
        Search{' '}
        <span className="muted st-hint">
          our items and the discussions, to add what you find to the evidence or to a lead
        </span>
      </summary>
      <form
        className="st-addlead-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim().length >= 3) void run({ query: query.trim(), source, mode, days: wide ?? undefined });
        }}
      >
        <div className="st-hit-search">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={300}
            placeholder="Search: names, places, numbers, or a sentence"
            aria-label="What to search for"
          />
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as 'items' | 'discussions')}
            aria-label="Where to search"
          >
            <option value="items">Our items</option>
            <option value="discussions">Discussions</option>
          </select>
          {source === 'items' && (
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as SearchMode)}
              aria-label="How to search"
              title="Meaning finds items that say the same thing in other words. Words finds the exact names and numbers you typed."
            >
              <option value="both">Meaning and words</option>
              <option value="words">Words only</option>
              <option value="meaning">Meaning only</option>
            </select>
          )}
          {source === 'discussions' && (
            <button type="submit" className="st-btn" disabled={query.trim().length < 3 || searching}>
              {searching ? 'Searching…' : 'Search'}
            </button>
          )}
        </div>
        <p className="muted st-hint">
          {source === 'items'
            ? 'Items our system collected, filtered and summarised: news, Reddit posts and comments, tweets and 4chan posts. They are what the agents search first. Results appear as you type.'
            : 'What people wrote, as they wrote it: Reddit posts, tweets and 4chan opening posts. Not summarised and not filtered, so there is more noise, and each one is a claim, not a fact. Words only. It can take up to 30 seconds: press Search.'}
        </p>
      </form>
      {results && (
        <p className="st-hit-head">
          Results · {shown}
          <span className="muted st-hint">
            {' '}
            · the last {results.days} days
            {WIDER.filter((d) => d > results.days).map((d) => (
              <span key={d}>
                {' · '}
                <button type="button" className="st-linkbtn" disabled={searching} onClick={() => widen(d)}>
                  search {d} days
                </button>
              </span>
            ))}
            {searching && ' · searching…'}
          </span>
        </p>
      )}
      {results && shown === 0 && !searching && (
        <p className="muted st-hint">Nothing found in the last {results.days} days.</p>
      )}
      {results?.items.map((i) => (
        <div key={i.key} className="st-hit">
          <p>
            <Linked url={i.url}>{i.title ?? i.summary.slice(0, 120)}</Linked>
            <span className="muted st-hint">
              {' '}
              {KIND_LABEL[i.kind] ?? i.kind} · {i.source} · {f.dayMonth(i.publishedAt)}
              {i.similarity !== null && ` · ${Math.round(i.similarity * 100)}% similar`}
            </span>
          </p>
          <p className="st-hit-text">{i.summary}</p>
          <span className="st-hit-actions">{add(i.key, have.has(i.key))}</span>
        </div>
      ))}
      {results?.talk.map((t) => (
        <div key={t.ref} className="st-hit">
          <p>
            <Linked url={t.url}>{t.title ?? t.text.slice(0, 120)}</Linked>
            <span className="muted st-hint">
              {' '}
              {KIND_LABEL[t.kind] ?? 'post'} · {t.source} · {f.dayMonth(t.publishedAt)}
            </span>
          </p>
          <p className="st-hit-text">{t.text.length > 400 ? t.text.slice(0, 400) + '…' : t.text}</p>
          <span className="st-hit-actions">{add(t.ref, t.key !== null)}</span>
        </div>
      ))}
    </details>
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

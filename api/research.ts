// Research runs: an analyst asks a question that needs several searches and gets a sourced report (analyze/research/ does the work).
//   POST   /research        { question, days?, mode? }   queue a run (it has no money limit: only the rounds and the searches per round); the research worker takes it within seconds
//   GET    /research        the runs made, newest first
//   GET    /research/:id    one run: its status and trace (growing while it works), and the report when done
//   POST   /research/:id/commands  a person steering a supervised session: { kind: 'lead_choice', lead, choice } | { kind: 'continue' } | { kind: 'write_report' }
//   POST   /research/:id/leads     a person adding a lead by hand: { text, matters?, howToCheck? }
//   POST   /research/:id/stars     star or unstar a source of the evidence: { key, starred }
//   POST   /research/:id/items     bring results of the latest search by hand into the evidence: { refs }
//   POST   /research/:id/leads/:lead/items  attach to a lead results of that search, or evidence by key: { refs }
//   POST   /research/:id/checks   a search while the session waits, for a lead { lead } or an agent sent to find something out { question }; /checks/:check { decision, as? } uses or discards it
//   POST   /research/:id/searches  a search by hand over our items or the discussions: { query, source, mode?, days? }
//   PUT    /research/:id/report         a person's edit of a finished report: { text }; the citations are checked again; the model's text is kept
//   POST   /research/:id/report/restore put the model's text back
//   POST   /research/:id/questions  a question about the run, answered from what it holds (no new search): { question }; the worker answers it
//   DELETE /research/:id    cancel it (the worker stops at its next step; what was spent stays spent)
// Who may do this is decided before a request gets here (api/auth/access.ts): analysts and administrators.
import express, { Router, type Response } from 'express';
import { z } from 'zod';
import { client as sql } from '../store/db';
import { RESEARCH } from '../analyze/config';
import {
  Research,
  ResearchCommandBody,
  ResearchCreated,
  ResearchList,
  ResearchMode,
  type ResearchSession,
  type ResearchSummary,
  ResearchCheckBody,
  ResearchLeadBody,
  ResearchQuestionAsked,
  ResearchQuestionBody,
  type ResearchQuestion,
  ResearchReportBody,
  ResearchReportSaved,
  ResearchSearchBody,
  ResearchRefsBody,
  ResearchStarBody,
  ResearchSearchResult,
  ResearchCheckDecision,
  type ResearchCheck,
} from './contract';
import type { Me } from './auth/access';
import { recheckReport } from '../analyze/research/cite';
import { canStartRound, type Lead, parseLeads, type SessionState } from '../analyze/research/loop';
import { attach, type CommandRow, currentChoices, openLeads } from '../analyze/research/session';
import { findItems } from '../analyze/lib/find-items';
import { searchTalk } from '../analyze/lib/find-talk';

// Who is asking, for what only the person who started a session may do. With the login off (development) there is one person.
export type Asker = Pick<Me, 'email' | 'name'> & { admin: boolean };
export type CommandResult = 'ok' | 'unknown' | 'forbidden' | 'not_waiting' | 'bad_lead' | 'cannot_continue';
// What came of an edit of the report: the counts of what the check took out of the saved text, or why it was refused.
// 'not_done': the run has no finished report; 'unchanged': the text is what is already saved; 'no_original': there is no edit to undo; 'busy': changed at the same moment.
// What came of asking a question: its id, or why not. 'not_askable': the run has no report and is not waiting; 'too_many': RESEARCH.answerMaxQuestions asked
// already; 'busy': an earlier question has not been answered yet.
export type AskResult = { questionId: number } | 'unknown' | 'forbidden' | 'not_askable' | 'too_many' | 'busy';
export type ReportResult =
  { removed: number; misplaced: number } | 'unknown' | 'forbidden' | 'not_done' | 'unchanged' | 'no_original' | 'busy';

export interface ResearchStore {
  // null: too many runs are queued or working (RESEARCH.maxActive); each one costs money.
  create(question: string, days: number, mode: 'auto' | 'supervised', by: Asker): Promise<{ id: number } | null>;
  list(limit: number): Promise<ResearchSummary[]>;
  get(id: number, by: Asker): Promise<Research | null>;
  // 'finished' = it was already done, failed or cancelled.
  cancel(id: number): Promise<'cancelled' | 'unknown' | 'finished'>;
  command(id: number, by: Asker, body: ResearchCommandBody): Promise<CommandResult>;
  // A person's edit of a finished report (only the one who asked, or an administrator): the text is checked again by the rules of the model's report, the
  // model's own text is kept (once, the first time) so that the edit can be undone, and who and when is kept.
  editReport(id: number, by: Asker, text: string): Promise<ReportResult>;
  // Put the model's text back.
  restoreReport(id: number, by: Asker): Promise<ReportResult>;
  // A question about the run, answered by the worker from what the run holds. Only the one who asked the run, or an administrator, may ask.
  askQuestion(id: number, by: Asker, question: string): Promise<AskResult>;
  // Add a lead by hand to the round the session is at; it is followed unless the person drops it. 'busy': another lead was added at the same moment.
  addLead(id: number, by: Asker, lead: ResearchLeadBody): Promise<CommandResult | 'busy'>;
  // A search by hand over our items or the discussions; the results are kept as the latest, so that they can be brought into the evidence.
  search(id: number, by: Asker, body: ResearchSearchBody): Promise<ResearchSearchResult | CommandResult>;
  // Star or unstar a source of the evidence ('bad_ref': the session does not have it).
  star(id: number, by: Asker, key: string, starred: boolean): Promise<CommandResult | 'busy' | 'bad_ref'>;
  // Bring results of the latest search into the session's evidence ('bad_ref': one is not among them).
  addItems(id: number, by: Asker, refs: string[]): Promise<CommandResult | 'busy' | 'bad_ref'>;
  // Attach to a lead results of the latest search, or evidence the session has, by key.
  addLeadItems(id: number, by: Asker, lead: string, refs: string[]): Promise<CommandResult | 'busy' | 'bad_ref'>;
  // "Check it now" (a lead's id), or an agent sent to find something out in the person's own words ({ question }): queue one search; at most one check
  // undecided at a time ('busy').
  check(id: number, by: Asker, target: string | { question: string }): Promise<CommandResult | 'busy'>;
  // Use a finished check or discard it. `as` (default 'agent'): its sources join the evidence and the main model is told what it found; 'leads': the sources join
  // and each of its open points ("Worth following:" lines) becomes a lead; 'both'. 'no_leads': it found no open point to turn into a lead.
  decide(
    id: number,
    by: Asker,
    checkId: number,
    decision: 'use' | 'discard',
    as?: 'agent' | 'leads' | 'both',
  ): Promise<CommandResult | 'no_check' | 'not_ready' | 'no_leads'>;
}

interface Row {
  id: number;
  created_at: string;
  question: string;
  days: number;
  cap_usd: string | null;
  mode: 'auto' | 'supervised';
  round: number;
  created_by_name: string | null;
  status: ResearchSummary['status'];
  partial: boolean;
  cost_usd: string;
  error: string | null;
  steps?: Research['steps'];
  report?: Research['report'];
  state?: SessionState | null;
  waiting_since?: string | null;
  created_by?: string | null;
}

const COLUMNS = sql`id::int, created_at::text, question, days::int, cap_usd::text, mode, round::int, created_by_name, status, partial, cost_usd::text, error`;

const toSummary = (r: Row): ResearchSummary => ({
  id: r.id,
  createdAt: new Date(r.created_at).toISOString(),
  question: r.question,
  days: r.days,
  capUsd: r.cap_usd === null ? null : Number(r.cap_usd),
  mode: r.mode,
  round: r.round,
  createdByName: r.created_by_name,
  status: r.status,
  partial: r.partial,
  costUsd: Number(r.cost_usd),
  error: r.error,
});

const toCommand = (c: {
  id: number;
  kind: string;
  args: Record<string, unknown>;
  actor: string;
  created_at: string;
  applied_at: string | null;
  error: string | null;
}): CommandRow => ({
  id: c.id,
  kind: c.kind,
  args: c.args,
  actor: c.actor,
  createdAt: new Date(c.created_at).toISOString(),
  appliedAt: c.applied_at ? new Date(c.applied_at).toISOString() : null,
  error: c.error,
});

const mayAct = (row: Pick<Row, 'created_by'>, by: Asker) =>
  by.admin || (!!row.created_by && row.created_by === by.email);

// The evidence as the page shows it: nothing is cited yet.
function toEvidence(ev: SessionState['evidence'] | undefined): ResearchSession['evidence'] {
  return {
    items: (ev?.items ?? []).map((i) => ({
      ...i,
      kind: i.kind as ResearchSession['evidence']['items'][number]['kind'],
      cited: false,
    })),
    web: (ev?.web ?? []).map((w) => ({
      key: w.key,
      title: w.title,
      url: w.url,
      description: w.description,
      cited: false,
    })),
    talk: (ev?.talk ?? []).map((t) => ({
      key: t.key,
      kind: t.kind,
      source: t.source,
      author: t.author,
      title: t.title,
      text: t.text,
      url: t.url,
      publishedAt: t.publishedAt,
      cited: false,
    })),
  };
}

// What the page needs while a supervised session waits (and to read what became of it afterwards).
function toSession(row: Row, commands: CommandRow[], by: Asker, checks: ResearchCheck[] = []): ResearchSession | null {
  if (row.mode !== 'supervised') return null;
  const state = row.state ?? null;
  const leads: Lead[] = state?.leads ?? [];
  const open = new Set(openLeads(leads, state?.round ?? 0).map((l) => l.id));
  const choices: Record<string, 'follow' | 'agent' | 'drop'> = {};
  for (const [lead, choice] of currentChoices(commands)) if (open.has(lead)) choices[lead] = choice;
  const idleMs = RESEARCH.sessionIdleDays * 86_400_000;
  const since = row.waiting_since ? new Date(row.waiting_since) : null;
  const ev = state?.evidence;
  return {
    checks,
    maxRounds: RESEARCH.maxRounds,
    leads,
    starred: state?.starred ?? [],
    choices,
    commands: commands.map((c) => ({
      id: c.id,
      kind: c.kind,
      args: c.args,
      actor: c.actor,
      createdAt: c.createdAt,
      appliedAt: c.appliedAt,
      error: c.error,
    })),
    evidence: toEvidence(ev),
    canContinue:
      row.status === 'waiting' &&
      canStartRound(row.round, Number(row.cost_usd), row.cap_usd === null ? null : Number(row.cap_usd)),
    waitingSince: since ? since.toISOString() : null,
    closesAt: since && row.status === 'waiting' ? new Date(since.getTime() + idleMs).toISOString() : null,
    mayAct: mayAct(row, by),
  };
}

// Save a state an action of the page produced, only if nobody changed it meanwhile and the session still waits ('busy': try again).
// Save a finished run's report only if nobody changed it since it was read (the same compare-and-set as the session's state).
async function saveReport(id: number, old: unknown, next: unknown): Promise<boolean> {
  const done = await sql`
    UPDATE research_runs SET report = ${JSON.stringify(next)}::jsonb
    WHERE id = ${id} AND status = 'done' AND report = ${JSON.stringify(old)}::jsonb RETURNING id`;
  return done.length > 0;
}

// The questions asked about a run, oldest first.
async function questionsOf(runId: number): Promise<ResearchQuestion[]> {
  const rows = await sql<
    {
      id: number;
      question: string;
      status: ResearchQuestion['status'];
      answer: string | null;
      removed: number;
      cost_usd: string;
      error: string | null;
      created_by_name: string | null;
      created_by: string;
      created_at: string;
      answered_at: string | null;
    }[]
  >`SELECT id::int, question, status, answer, removed::int, cost_usd::text, error, created_by_name, created_by, created_at::text, answered_at::text
    FROM research_questions WHERE run_id = ${runId} ORDER BY id`;
  return rows.map((r) => ({
    id: r.id,
    question: r.question,
    status: r.status,
    answer: r.answer,
    removed: r.removed,
    costUsd: Number(r.cost_usd),
    error: r.error,
    askedBy: r.created_by_name ?? r.created_by,
    createdAt: new Date(r.created_at).toISOString(),
    answeredAt: r.answered_at ? new Date(r.answered_at).toISOString() : null,
  }));
}

async function saveIfUnchanged(id: number, old: SessionState, next: SessionState): Promise<'ok' | 'busy'> {
  const [made] = await sql<{ id: number }[]>`
    UPDATE research_runs SET state = ${JSON.stringify(next)}::jsonb
    WHERE id = ${id} AND status = 'waiting' AND state = ${JSON.stringify(old)}::jsonb
    RETURNING id::int`;
  return made ? 'ok' : 'busy';
}

export const dbResearch: ResearchStore = {
  async create(question, days, mode, by) {
    // One statement, so two requests at once cannot both slip under the limit.
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO research_runs (question, days, mode, created_by, created_by_name)
      SELECT ${question}, ${days}, ${mode}, ${by.email}, ${by.name}
      WHERE (SELECT count(*) FROM research_runs WHERE status IN ('queued', 'working')) < ${RESEARCH.maxActive}
      RETURNING id::int`;
    return row ?? null;
  },
  async list(limit) {
    return (await sql<Row[]>`SELECT ${COLUMNS} FROM research_runs ORDER BY id DESC LIMIT ${limit}`).map(toSummary);
  },
  async get(id, by) {
    const [row] = await sql<Row[]>`
      SELECT ${COLUMNS}, steps, report, state, waiting_since::text, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return null;
    const commands =
      row.mode === 'supervised'
        ? (
            await sql<
              {
                id: number;
                kind: string;
                args: Record<string, unknown>;
                actor: string;
                created_at: string;
                applied_at: string | null;
                error: string | null;
              }[]
            >`SELECT id::int, kind, args, actor, created_at::text, applied_at::text, error FROM research_commands WHERE run_id = ${id} ORDER BY id`
          ).map(toCommand)
        : [];
    const checks =
      row.mode === 'supervised'
        ? (
            await sql<
              {
                id: number;
                lead_id: string | null;
                question: string | null;
                status: ResearchCheck['status'];
                decision: 'use' | 'discard' | null;
                used_as: ResearchCheck['usedAs'];
                findings: string | null;
                evidence: SessionState['evidence'] | null;
                steps: Research['steps'] | null;
                cost_usd: string;
                error: string | null;
                created_at: string;
              }[]
            >`SELECT id::int, lead_id, question, status, decision, used_as, findings, evidence, steps, cost_usd::text, error, created_at::text
              FROM research_checks WHERE run_id = ${id} AND base_round = ${row.round} ORDER BY id`
          ).map((c): ResearchCheck => ({
            id: c.id,
            lead: c.lead_id,
            question: c.question,
            status: c.status,
            decision: c.decision,
            usedAs: c.used_as,
            findings: c.findings,
            found: toEvidence(c.evidence ?? undefined),
            calls: (c.steps ?? []).flatMap((x) =>
              x.kind === 'tool' ? [{ name: x.name, query: x.query, found: x.found.length }] : [],
            ),
            costUsd: Number(c.cost_usd),
            error: c.error,
            createdAt: new Date(c.created_at).toISOString(),
          }))
        : [];
    return {
      ...toSummary(row),
      steps: row.steps ?? [],
      report: row.report ?? null,
      session: toSession(row, commands, by, checks),
      mayEdit: mayAct(row, by),
      questions: await questionsOf(id),
    };
  },
  async editReport(id, by, text) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, report, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.status !== 'done' || !row.report) return 'not_done';
    const old = row.report;
    if (text === old.text) return 'unchanged';
    const checked = recheckReport({ items: old.items, web: old.web, talk: old.talk ?? [] }, text);
    // `removed` and `misplaced` stay what the model's text had taken out; this check's own counts go back to the person.
    const next = {
      ...old,
      text: checked.text,
      items: checked.items,
      web: checked.web,
      talk: checked.talk,
      original: old.original ?? old.text,
      edited: { at: new Date().toISOString(), by: by.name ?? by.email },
    };
    return (await saveReport(id, old, next)) ? { removed: checked.removed, misplaced: checked.misplaced } : 'busy';
  },
  async restoreReport(id, by) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, report, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.status !== 'done' || !row.report) return 'not_done';
    const old = row.report;
    if (old.original === undefined) return 'no_original';
    const checked = recheckReport({ items: old.items, web: old.web, talk: old.talk ?? [] }, old.original);
    const { original: _o, edited: _e, ...kept } = old;
    const next = { ...kept, text: checked.text, items: checked.items, web: checked.web, talk: checked.talk };
    return (await saveReport(id, old, next)) ? { removed: 0, misplaced: 0 } : 'busy';
  },
  async askQuestion(id, by, question) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, report, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (!((row.status === 'done' && row.report) || (row.status === 'waiting' && row.state))) return 'not_askable';
    // One statement: fewer than the most, and none waiting for its answer.
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_questions (run_id, question, created_by, created_by_name)
      SELECT ${id}, ${question}, ${by.email}, ${by.name ?? null}
      WHERE (SELECT count(*) FROM research_questions WHERE run_id = ${id}) < ${RESEARCH.answerMaxQuestions}
        AND NOT EXISTS (SELECT 1 FROM research_questions WHERE run_id = ${id} AND status IN ('queued', 'working'))
      RETURNING id::int`;
    if (made) return { questionId: made.id };
    const [n] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM research_questions WHERE run_id = ${id}`;
    return n!.n >= RESEARCH.answerMaxQuestions ? 'too_many' : 'busy';
  },
  async cancel(id) {
    const done = await sql`
      UPDATE research_runs SET status = 'cancelled', finished_at = now()
      WHERE id = ${id} AND status IN ('queued', 'working', 'waiting') RETURNING id`;
    if (done.length) return 'cancelled';
    const [exists] = await sql`SELECT 1 FROM research_runs WHERE id = ${id}`;
    return exists ? 'finished' : 'unknown';
  },
  async command(id, by, body) {
    const [row] = await sql<Row[]>`
      SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    if (body.kind === 'lead_choice' && !openLeads(row.state.leads, row.state.round).some((l) => l.id === body.lead))
      return 'bad_lead';
    if (
      body.kind === 'continue' &&
      !canStartRound(row.round, Number(row.cost_usd), row.cap_usd === null ? null : Number(row.cap_usd))
    )
      return 'cannot_continue';
    const args = body.kind === 'lead_choice' ? { lead: body.lead, choice: body.choice } : {};
    // Only while it is still waiting: the worker may have taken it between the read and this insert.
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_commands (run_id, kind, args, actor)
      SELECT ${id}, ${body.kind}, ${JSON.stringify(args)}::jsonb, ${by.email}
      WHERE EXISTS (SELECT 1 FROM research_runs WHERE id = ${id} AND status = 'waiting')
      RETURNING id::int`;
    if (made && body.kind !== 'lead_choice')
      await sql`UPDATE research_checks SET decision = 'discard' WHERE run_id = ${id} AND decision IS NULL`; // starting the round leaves them behind
    return made ? 'ok' : 'not_waiting';
  },
  async addLead(id, by, body) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    const old = row.state;
    const n = old.leads.reduce((m, l) => Math.max(m, Number(/^L(\d+)$/.exec(l.id)?.[1] ?? 0)), 0);
    const lead: Lead = {
      id: `L${n + 1}`,
      round: old.round,
      delegate: 0,
      text: body.text,
      keys: [],
      suggestion: 'follow',
      why: '',
      ...(body.matters ? { matters: body.matters } : {}),
      ...(body.howToCheck ? { howToCheck: body.howToCheck } : {}),
      manual: true,
    };
    return saveIfUnchanged(id, old, { ...old, leads: [...old.leads, lead] });
  },
  async star(id, by, key, starred) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    const ev = row.state.evidence;
    if (![...ev.items, ...ev.web, ...ev.talk].some((e) => e.key === key)) return 'bad_ref';
    const now = new Set(row.state.starred ?? []);
    if (starred) now.add(key);
    else now.delete(key);
    return saveIfUnchanged(id, row.state, { ...row.state, starred: [...now] });
  },
  async addItems(id, by, refs) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    const r = attach(row.state, null, refs);
    if (r.missing.length) return 'bad_ref';
    return saveIfUnchanged(id, row.state, r.state);
  },
  async addLeadItems(id, by, leadId, refs) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    if (!openLeads(row.state.leads, row.state.round).some((l) => l.id === leadId)) return 'bad_lead';
    const r = attach(row.state, leadId, refs);
    if (r.missing.length) return 'bad_ref';
    return saveIfUnchanged(id, row.state, r.state);
  },
  async search(id, by, body) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    // What a search costs (an embedding of the query, a fraction of a cent) is not added to the run. It looks back as far as the session does,
    // unless the person asked for more.
    const days = body.days ?? row.days;
    const items =
      body.source === 'items'
        ? await findItems(body.query, days, RESEARCH.itemsPerSearch, () => undefined, undefined, body.mode)
        : [];
    const talk = body.source === 'discussions' ? await searchTalk(body.query, { days }) : [];
    // The latest results replace the earlier ones; only while it still waits (the state may have changed during the search, so only `found` is set).
    const kept = { items, talk: talk.slice(0, RESEARCH.talkResults) };
    const [saved] = await sql<{ id: number }[]>`
      UPDATE research_runs SET state = jsonb_set(state, '{found}', ${JSON.stringify(kept)}::jsonb)
      WHERE id = ${id} AND status = 'waiting' RETURNING id::int`;
    if (!saved) return 'not_waiting';
    const have = row.state.evidence.talk;
    return {
      days,
      items: items.map((i) => ({
        ...i,
        kind: i.kind as ResearchSearchResult['items'][number]['kind'],
        cited: false,
      })),
      talk: kept.talk.map((t) => ({
        ref: t.id,
        key: have.find((e) => e.id === t.id)?.key ?? null,
        kind: t.kind,
        source: t.source,
        author: t.author,
        title: t.title,
        text: t.text,
        url: t.url,
        publishedAt: t.publishedAt,
      })),
    };
  },
  async check(id, by, target) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    const lead = typeof target === 'string' ? target : null;
    const question = typeof target === 'string' ? null : target.question;
    if (lead && !openLeads(row.state.leads, row.state.round).some((l) => l.id === lead)) return 'bad_lead';
    // One statement: no check undecided, and the session still waiting.
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_checks (run_id, lead_id, question, base_round, created_by)
      SELECT ${id}, ${lead}::text, ${question}::text, ${row.round}, ${by.email}
      WHERE EXISTS (SELECT 1 FROM research_runs WHERE id = ${id} AND status = 'waiting')
        AND NOT EXISTS (SELECT 1 FROM research_checks WHERE run_id = ${id} AND decision IS NULL AND status <> 'failed')
      RETURNING id::int`;
    return made ? 'ok' : 'busy';
  },
  async decide(id, by, checkId, decision, as = 'agent') {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    const [c] = await sql<
      {
        status: string;
        decision: string | null;
        base_round: number;
        lead_id: string | null;
        question: string | null;
        findings: string | null;
        evidence: SessionState['evidence'] | null;
      }[]
    >`SELECT status, decision, base_round::int, lead_id, question, findings, evidence FROM research_checks WHERE id = ${checkId} AND run_id = ${id}`;
    if (!c) return 'no_check';
    if (c.decision !== null) return 'ok'; // decided already: nothing more to do
    if (decision === 'discard') {
      await sql`UPDATE research_checks SET decision = 'discard' WHERE id = ${checkId} AND decision IS NULL`;
      return 'ok';
    }
    if (row.status !== 'waiting' || !row.state || c.base_round !== row.round) return 'not_waiting';
    if (c.status !== 'done' || !c.evidence || !c.findings) return 'not_ready';
    // Into the session's state, only while the session still waits and the check is undecided, so it happens once: the sources it found (always: a lead or a
    // note names them by key), a note to the main model, which reads it at the start of the next round ('agent', 'both'), and the open points of its findings as
    // new leads ('leads', 'both'): a point already among the leads is not added again.
    const state = row.state;
    const have = {
      items: new Set(state.evidence.items.map((i) => i.key)),
      web: new Set(state.evidence.web.map((w) => w.key)),
      talk: new Set(state.evidence.talk.map((t) => t.key)),
    };
    const known = new Set(state.leads.map((l) => l.text.toLowerCase()));
    const fresh = as === 'agent' ? [] : parseLeads(c.findings).filter((l) => !known.has(l.text.toLowerCase()));
    if (as !== 'agent' && fresh.length === 0) return 'no_leads';
    const top = state.leads.reduce((m, l) => Math.max(m, Number(/^L(\d+)$/.exec(l.id)?.[1] ?? 0)), state.leadSeq ?? 0);
    const added: Lead[] = fresh.map((l, i) => ({
      id: `L${top + i + 1}`,
      round: state.round,
      delegate: 0,
      text: l.text,
      keys: l.keys,
      suggestion: 'follow',
      why: '',
    }));
    const lead = c.lead_id ? state.leads.find((l) => l.id === c.lead_id) : undefined;
    const what = c.lead_id
      ? `one lead checked: "${lead?.text ?? c.lead_id}"`
      : `an agent sent to find out: "${c.question}"`;
    const next: SessionState = {
      ...state,
      evidence: {
        items: [...state.evidence.items, ...c.evidence.items.filter((i) => !have.items.has(i.key))],
        web: [...state.evidence.web, ...c.evidence.web.filter((w) => !have.web.has(w.key))],
        talk: [...state.evidence.talk, ...c.evidence.talk.filter((t) => !have.talk.has(t.key))],
      },
      leads: [...state.leads, ...added],
      leadSeq: Math.max(state.leadSeq ?? 0, top + added.length),
      messages:
        as === 'leads'
          ? state.messages
          : [
              ...state.messages,
              {
                role: 'user',
                content: `While the analyst waited, they had ${what}. The searcher found:\n${c.findings}\nThe sources it cites are now among your evidence. Use them like the others.`,
              },
            ],
    };
    const done = await sql`
      WITH d AS (UPDATE research_checks SET decision = 'use', used_as = ${as} WHERE id = ${checkId} AND decision IS NULL RETURNING 1)
      UPDATE research_runs SET state = ${JSON.stringify(next)}::jsonb
      WHERE id = ${id} AND status = 'waiting' AND EXISTS (SELECT 1 FROM d) RETURNING id`;
    return done.length ? 'ok' : 'not_waiting';
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noResearch: ResearchStore = {
  create: async () => {
    throw new Error('research needs the database');
  },
  list: async () => [],
  get: async () => null,
  cancel: async () => 'unknown',
  command: async () => 'unknown',
  editReport: async () => 'unknown',
  restoreReport: async () => 'unknown',
  askQuestion: async () => 'unknown',
  addLead: async () => 'unknown',
  addLeadItems: async () => 'unknown',
  addItems: async () => 'unknown',
  star: async () => 'unknown',
  search: async () => 'unknown',
  check: async () => 'unknown',
  decide: async () => 'unknown',
};

const Body = z.strictObject({
  mode: ResearchMode.default('auto'),
  question: z.string().trim().min(RESEARCH.minChars).max(RESEARCH.maxChars),
  days: z.number().int().min(1).max(RESEARCH.maxDays).default(RESEARCH.defaultDays),
});

const bad = (res: Response, error: string) => void res.status(400).json({ error });

// The person asking. The login can be off in development: then the one person is whoever the API says (api/auth/mode.ts), never nobody.
const asker = (res: Response): Asker => {
  const me = res.locals.me as Me | null | undefined;
  return { email: me?.email ?? 'unknown', name: me?.name ?? me?.email ?? 'unknown', admin: me?.role === 'admin' };
};

export function researchRouter(store: ResearchStore): Router {
  const router = Router();
  router.use(express.json({ limit: '64kb' })); // a report is up to about 6 KB; an edit may add to it

  router.get('/', async (_req, res) => {
    res.json(ResearchList.parse({ runs: await store.list(50) }));
  });

  router.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const found = await store.get(id, asker(res));
    if (!found) return void res.status(404).json({ error: `no research run ${id}` });
    res.json(Research.parse(found));
  });

  router.post('/:id/commands', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchCommandBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.command(id, asker(res), body.data);
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can steer this session' });
    if (r === 'not_waiting') return void res.status(409).json({ error: `research run ${id} is not waiting for you` });
    if (r === 'bad_lead')
      return void res.status(409).json({ error: 'that lead is not one of the leads still to decide' });
    if (r === 'cannot_continue')
      return void res.status(409).json({ error: 'no round is left (rounds or money): write the report' });
    res.status(201).json({ id, accepted: body.data.kind });
  });

  const answer = (res: Response, id: number, r: string) => {
    if (r === 'unknown' || r === 'no_check')
      return void res.status(404).json({ error: `no such research run or check` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can steer this session' });
    if (r === 'not_waiting') return void res.status(409).json({ error: `research run ${id} is not waiting for you` });
    if (r === 'bad_lead')
      return void res.status(409).json({ error: 'that lead is not one of the leads still to decide' });
    if (r === 'busy')
      return void res.status(409).json({ error: 'a check is still undecided: use it or discard it first' });
    if (r === 'not_ready') return void res.status(409).json({ error: 'that check has not finished' });
    if (r === 'no_leads')
      return void res
        .status(409)
        .json({ error: 'it found no open point to turn into a lead: give it to the main agent instead' });
    res.status(201).json({ id });
  };
  router.post('/:id/leads', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchLeadBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.addLead(id, asker(res), body.data);
    if (r === 'busy') return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
    answer(res, id, r);
  });
  router.post('/:id/stars', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchStarBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.star(id, asker(res), body.data.key, body.data.starred);
    if (r === 'busy') return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
    if (r === 'bad_ref') return void res.status(409).json({ error: 'the session has no such source' });
    answer(res, id, r);
  });
  router.post('/:id/items', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchRefsBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.addItems(id, asker(res), body.data.refs);
    if (r === 'busy') return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
    if (r === 'bad_ref')
      return void res.status(409).json({ error: 'one of those results is not from your latest search: search again' });
    answer(res, id, r);
  });
  router.post('/:id/leads/:lead/items', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchRefsBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.addLeadItems(id, asker(res), req.params.lead!, body.data.refs);
    if (r === 'busy') return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
    if (r === 'bad_ref')
      return void res.status(409).json({ error: 'one of those results is not from your latest search: search again' });
    answer(res, id, r);
  });
  router.post('/:id/searches', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchSearchBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.search(id, asker(res), body.data);
    if (typeof r === 'string') return answer(res, id, r);
    res.json(ResearchSearchResult.parse(r));
  });
  router.post('/:id/checks', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchCheckBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    answer(
      res,
      id,
      await store.check(id, asker(res), 'lead' in body.data ? body.data.lead : { question: body.data.question }),
    );
  });
  router.post('/:id/checks/:check', async (req, res) => {
    const id = Number(req.params.id);
    const checkId = Number(req.params.check);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(checkId) || checkId <= 0)
      return bad(res, 'bad id');
    const body = ResearchCheckDecision.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    answer(res, id, await store.decide(id, asker(res), checkId, body.data.decision, body.data.as));
  });

  router.post('/', async (req, res) => {
    const body = Body.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const made = await store.create(body.data.question, body.data.days, body.data.mode, asker(res));
    if (!made)
      return void res
        .status(429)
        .json({ error: `${RESEARCH.maxActive} runs are already waiting or working; try again when one is done` });
    res.status(201).json(ResearchCreated.parse(made));
  });

  // What the store said about an edit of the report, as a status.
  const reportAnswer = (res: Response, id: number, r: ReportResult) => {
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can edit this report' });
    if (r === 'not_done')
      return void res.status(409).json({ error: `research run ${id} has no finished report to edit` });
    if (r === 'unchanged') return void res.status(409).json({ error: 'the text is the same as the saved report' });
    if (r === 'no_original')
      return void res.status(409).json({ error: 'this report has not been edited: there is nothing to restore' });
    if (r === 'busy')
      return void res.status(409).json({ error: 'the report changed at the same moment: reload it and try again' });
    res.json(ResearchReportSaved.parse({ id, ...r }));
  };
  router.put('/:id/report', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchReportBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    reportAnswer(res, id, await store.editReport(id, asker(res), body.data.text));
  });
  router.post('/:id/report/restore', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    reportAnswer(res, id, await store.restoreReport(id, asker(res)));
  });

  router.post('/:id/questions', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchQuestionBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.askQuestion(id, asker(res), body.data.question);
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can ask questions of this run' });
    if (r === 'not_askable')
      return void res.status(409).json({
        error: `research run ${id} has no report yet and is not waiting for you: there is nothing to answer from`,
      });
    if (r === 'too_many')
      return void res.status(409).json({
        error: `${RESEARCH.answerMaxQuestions} questions were asked of this run already: start a new research`,
      });
    if (r === 'busy') return void res.status(409).json({ error: 'the last question has not been answered yet' });
    res.status(201).json(ResearchQuestionAsked.parse({ id, questionId: r.questionId }));
  });

  router.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const r = await store.cancel(id);
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'finished') return void res.status(409).json({ error: `research run ${id} is already finished` });
    res.json({ id, status: 'cancelled' });
  });

  // A body that is not JSON: say so, instead of the default HTML page.
  router.use(((err, _req, res, next) => {
    if (err && typeof err === 'object' && 'type' in err && String(err.type).startsWith('entity.'))
      return bad(res, 'the body must be JSON, up to 64 KB');
    next(err);
  }) as express.ErrorRequestHandler);

  return router;
}

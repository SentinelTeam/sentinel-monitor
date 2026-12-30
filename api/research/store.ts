// Where the research runs are kept: research_runs, with its commands, checks and questions. This file queues a run and records what a
// person does to it; the worker that does the research is analyze/research/.
import { client as sql } from '../../store/db';
import { RESEARCH } from '../../analyze/config';
import {
  Research,
  ResearchCommandBody,
  type ResearchSession,
  type ResearchSummary,
  ResearchLeadBody,
  type ResearchQuestion,
  ResearchSearchBody,
  ResearchSearchResult,
  type ResearchCheck,
} from './schemas';
import type { Me } from '../auth/access';
import { recheckReport } from '../../analyze/research/cite';
import { canStartRound, type Lead, parseLeads, type SessionState } from '../../analyze/research/loop';
import {
  attach,
  type CommandRow,
  currentChoices,
  latestDraft,
  openLeads,
  useAnswer,
} from '../../analyze/research/session';
import { findItems } from '../../analyze/lib/find-items';
import { searchTalk } from '../../analyze/lib/find-talk';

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
  // `document`: the person's own text to start from, kept as the run's first `draft` command.
  create(
    question: string,
    days: number,
    mode: 'auto' | 'supervised',
    by: Asker,
    document?: string,
  ): Promise<{ id: number } | null>;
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
  // Give an answered question to the main agent of a session that waits: the next round, or the report, takes the answer into account. Once per question
  // ('ok' again after that). 'no_question': the run has no such question; 'not_ready': it has no answer; 'busy': the session changed at the same moment.
  useAnswer(id: number, by: Asker, questionId: number): Promise<CommandResult | 'no_question' | 'not_ready' | 'busy'>;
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
    draft: latestDraft(commands)?.text ?? null,
    // A draft's text is not sent with each of its versions (the page reads the run every few seconds): only how long it was.
    commands: commands.map((c) => ({
      id: c.id,
      kind: c.kind,
      args: c.kind === 'draft' ? { chars: typeof c.args.text === 'string' ? c.args.text.length : 0 } : c.args,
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

// The questions asked about a run, oldest first. `used`: the ones whose answers were given to the main agent (the session's state keeps their ids).
async function questionsOf(runId: number, used: number[] = []): Promise<ResearchQuestion[]> {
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
    used: used.includes(r.id),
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
  async create(question, days, mode, by, document) {
    // One statement, so two requests at once cannot both slip under the limit, and the document is there before a worker can take the run.
    const [row] = await sql<{ id: number }[]>`
      WITH made AS (
        INSERT INTO research_runs (question, days, mode, created_by, created_by_name)
        SELECT ${question}, ${days}, ${mode}, ${by.email}, ${by.name}
        WHERE (SELECT count(*) FROM research_runs WHERE status IN ('queued', 'working')) < ${RESEARCH.maxActive}
        RETURNING id),
      doc AS (
        INSERT INTO research_commands (run_id, kind, args, actor)
        SELECT id, 'draft', ${JSON.stringify({ text: document ?? '' })}::jsonb, ${by.email} FROM made WHERE ${!!document}
        RETURNING 1)
      SELECT id::int FROM made`;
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
      questions: await questionsOf(id, row.state?.usedAnswers),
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
  async useAnswer(id, by, questionId) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    const [q] = await sql<{ question: string; status: string; answer: string | null }[]>`
      SELECT question, status, answer FROM research_questions WHERE id = ${questionId} AND run_id = ${id}`;
    if (!q) return 'no_question';
    if (row.state?.usedAnswers?.includes(questionId)) return 'ok'; // given already: nothing more to do
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    if (q.status !== 'done' || !q.answer) return 'not_ready';
    return saveIfUnchanged(id, row.state, useAnswer(row.state, questionId, q.question, q.answer));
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
    const args =
      body.kind === 'lead_choice'
        ? { lead: body.lead, choice: body.choice }
        : body.kind === 'draft'
          ? { text: body.text }
          : body.kind === 'continue' && body.reply && row.round === 0
            ? { reply: body.reply } // a reply is to the reading of the question, which is shown only before the first round
            : {};
    // Only while it is still waiting: the worker may have taken it between the read and this insert.
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_commands (run_id, kind, args, actor)
      SELECT ${id}, ${body.kind}, ${JSON.stringify(args)}::jsonb, ${by.email}
      WHERE EXISTS (SELECT 1 FROM research_runs WHERE id = ${id} AND status = 'waiting')
      RETURNING id::int`;
    if (made && body.kind !== 'lead_choice' && body.kind !== 'draft')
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

// For a server without this store, and for tests that do not care.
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
  useAnswer: async () => 'unknown',
  addLead: async () => 'unknown',
  addLeadItems: async () => 'unknown',
  addItems: async () => 'unknown',
  star: async () => 'unknown',
  search: async () => 'unknown',
  check: async () => 'unknown',
  decide: async () => 'unknown',
};

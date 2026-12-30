// The research store on a real database: a run is made, listed, read, cancelled, and no more than RESEARCH.maxActive wait or work at once.
import { beforeEach, describe, expect, it } from 'vitest';
import { RESEARCH } from '../../../analyze/config';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { cleanReport } from '../../../analyze/research/cite';
import { newEvidence } from '../../../analyze/research/tools';
import { dbResearch, type Asker } from '../store';

beforeEach(resetData);

const ana: Asker = { email: 'ana@example.org', name: 'Ana Ruiz', admin: false };
const bob: Asker = { email: 'bob@example.org', name: 'Bob', admin: false };
const root: Asker = { email: 'root@example.org', name: 'Root', admin: true };

describe('dbResearch', () => {
  it('makes a queued run, lists it and reads it with an empty trace and no report', async () => {
    const made = await dbResearch.create('What is known about METR?', 7, 'auto', ana);
    expect(made).toEqual({ id: 1 });
    const [s] = await dbResearch.list(10);
    expect(s).toMatchObject({
      id: 1,
      question: 'What is known about METR?',
      days: 7,
      capUsd: null, // a new run has no money limit
      status: 'queued',
      mode: 'auto',
      createdByName: 'Ana Ruiz',
      partial: false,
      costUsd: 0,
    });
    expect(await dbResearch.get(1, ana)).toMatchObject({ steps: [], report: null, session: null });
    expect(await dbResearch.get(99, ana)).toBeNull();
  });

  it('refuses a run when RESEARCH.maxActive are already queued or working, and takes one again when one is done', async () => {
    for (let i = 0; i < RESEARCH.maxActive; i++)
      expect(await dbResearch.create('A question about something', 7, 'auto', ana)).not.toBeNull();
    expect(await dbResearch.create('One more question', 7, 'auto', ana)).toBeNull();
    await sql`UPDATE research_runs SET status = 'done' WHERE id = 1`;
    expect(await dbResearch.create('One more question', 7, 'auto', ana)).not.toBeNull();
  });

  it('cancels a queued or working run, and says finished or unknown otherwise', async () => {
    await dbResearch.create('A question about something', 7, 'auto', ana);
    expect(await dbResearch.cancel(1)).toBe('cancelled');
    expect(await dbResearch.cancel(1)).toBe('finished');
    expect(await dbResearch.cancel(99)).toBe('unknown');
    expect(await dbResearch.get(1, ana)).toMatchObject({ status: 'cancelled' });
  });
});

// A supervised session that has done one round and waits: the state as the worker saves it, with two leads from round 1.
const lead = (id: string, text: string, suggestion: 'follow' | 'skip' = 'follow') => ({
  id,
  round: 1,
  delegate: 1,
  text,
  keys: ['d2'],
  suggestion,
  why: '',
});
async function waitingSession(): Promise<number> {
  const made = (await dbResearch.create('What is known about METR?', 7, 'supervised', ana))!;
  const state = {
    version: 1,
    round: 1,
    delegations: 1,
    leadSeq: 2,
    messages: [],
    evidence: {
      items: [],
      web: [{ key: 'w1', title: 'METR', url: 'https://metr.org', description: 'The report.' }],
      talk: [],
    },
    leads: [lead('L1', 'The task selection changed between the reports'), lead('L2', 'METR funders', 'skip')],
  };
  await sql`
    UPDATE research_runs SET status = 'waiting', round = 1, waiting_since = now(), cost_usd = 0.05, state = ${JSON.stringify(state)}::jsonb
    WHERE id = ${made.id}`;
  return made.id;
}

describe('a supervised session', () => {
  it('is read with its leads, the evidence it was shown, who may steer it, and when it closes if nobody does', async () => {
    const id = await waitingSession();
    const run = (await dbResearch.get(id, ana))!;
    expect(run).toMatchObject({ mode: 'supervised', status: 'waiting', round: 1 });
    const s = run.session!;
    expect(s.leads.map((l) => l.id)).toEqual(['L1', 'L2']);
    expect(s.evidence.web.map((w) => w.key)).toEqual(['w1']);
    expect(s).toMatchObject({ mayAct: true, canContinue: true, maxRounds: RESEARCH.maxRounds });
    const closes = Date.parse(s.closesAt!) - Date.parse(s.waitingSince!);
    expect(closes).toBe(RESEARCH.sessionIdleDays * 86_400_000);
    // someone else reads it, but may not steer it; an administrator may
    expect((await dbResearch.get(id, bob))!.session!.mayAct).toBe(false);
    expect((await dbResearch.get(id, root))!.session!.mayAct).toBe(true);
  });

  it('takes a choice for a lead (the newest wins), and the commands are kept in order', async () => {
    const id = await waitingSession();
    expect(await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L1', choice: 'drop' })).toBe('ok');
    expect(await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L1', choice: 'follow' })).toBe('ok');
    const s = (await dbResearch.get(id, ana))!.session!;
    expect(s.choices).toEqual({ L1: 'follow' });
    expect(s.commands.map((c) => [c.kind, c.args, c.actor, c.appliedAt])).toEqual([
      ['lead_choice', { lead: 'L1', choice: 'drop' }, 'ana@example.org', null],
      ['lead_choice', { lead: 'L1', choice: 'follow' }, 'ana@example.org', null],
    ]);
  });

  it('refuses a command from someone else, for a lead that is not open, and when the session is not waiting', async () => {
    const id = await waitingSession();
    expect(await dbResearch.command(id, bob, { kind: 'continue' })).toBe('forbidden');
    expect(await dbResearch.command(id, root, { kind: 'lead_choice', lead: 'L2', choice: 'drop' })).toBe('ok'); // an administrator may
    expect(await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L9', choice: 'drop' })).toBe('bad_lead');
    expect(await dbResearch.command(99, ana, { kind: 'continue' })).toBe('unknown');
    await sql`UPDATE research_runs SET status = 'working' WHERE id = ${id}`;
    expect(await dbResearch.command(id, ana, { kind: 'continue' })).toBe('not_waiting');
    // an automatic run has nothing to steer
    const auto = (await dbResearch.create('A question about something', 7, 'auto', ana))!;
    expect(await dbResearch.command(auto.id, ana, { kind: 'continue' })).toBe('not_waiting');
  });

  it('will not start another round when none is left (rounds or money), but can still write the report', async () => {
    const id = await waitingSession();
    await sql`UPDATE research_runs SET round = ${RESEARCH.maxRounds - 1} WHERE id = ${id}`;
    expect((await dbResearch.get(id, ana))!.session!.canContinue).toBe(false);
    expect(await dbResearch.command(id, ana, { kind: 'continue' })).toBe('cannot_continue');
    expect(await dbResearch.command(id, ana, { kind: 'write_report' })).toBe('ok');
    // a run with no cap can always go on while rounds are left, whatever it has spent
    await sql`UPDATE research_runs SET round = 1, cost_usd = 5 WHERE id = ${id}`;
    expect((await dbResearch.get(id, ana))!.session!.canContinue).toBe(true);
    // one made before the limit was removed keeps its cap: the money nearly used up stops another round
    await sql`UPDATE research_runs SET cap_usd = 0.25, cost_usd = 0.24 WHERE id = ${id}`;
    expect((await dbResearch.get(id, ana))!.session!.canContinue).toBe(false);
  });

  it('can be cancelled while it waits', async () => {
    const id = await waitingSession();
    expect(await dbResearch.cancel(id)).toBe('cancelled');
    expect(await dbResearch.get(id, ana)).toMatchObject({ status: 'cancelled' });
  });
});

// A finished run with a report the model wrote: one item, one web page and one discussion post were shown; the report cites the item.
async function finishedRun(): Promise<number> {
  const made = await dbResearch.create('What happened at Binance?', 7, 'auto', ana);
  const e = newEvidence();
  e.items.set('n1', {
    key: 'n1',
    kind: 'news_article',
    source: 'rss:test',
    title: 'T',
    summary: 'S',
    url: null,
    discussionUrl: null,
    publishedAt: '2026-11-10T00:00:00.000Z',
    lang: 'en',
    similarity: 0.6,
    copies: 1,
  });
  e.web.set('w1', { key: 'w1', title: 'Page', url: 'https://web.example/1', description: 'D' });
  e.talk.set('d1', {
    key: 'd1',
    id: 'reddit_post:1',
    thread: { type: 'reddit', postId: 1 },
    kind: 'reddit_post',
    source: 'r/crypto',
    author: 'someone',
    title: 'T',
    text: 'what someone wrote',
    url: null,
    publishedAt: '2026-11-10T00:00:00.000Z',
    score: null,
  });
  const report = cleanReport(
    '## Answer\nIt happened [n1] [n9].\n\n## What people are saying\nA person said so [d1].',
    e,
  );
  await sql`UPDATE research_runs SET status = 'done', report = ${JSON.stringify(report)}::jsonb WHERE id = ${made!.id}`;
  return made!.id;
}

describe('a person edits a finished report', () => {
  it('saves the checked text, keeps the model’s text once, who and when, and works out again what is cited', async () => {
    const id = await finishedRun();
    const before = (await dbResearch.get(id, ana))!.report!;
    expect(before).toMatchObject({ removed: 1 }); // the model's [n9]
    const saved = await dbResearch.editReport(id, ana, '## Answer\nA page says so [w1] and a ghost [n77] [d1].');
    expect(saved).toEqual({ removed: 1, misplaced: 1 });
    const after = (await dbResearch.get(id, ana))!.report!;
    expect(after.text).toBe('## Answer\nA page says so [w1] and a ghost.');
    expect(after.original).toBe(before.text);
    expect(after.edited).toMatchObject({ by: 'Ana Ruiz' });
    expect(after.removed).toBe(1); // still what the model's own text had taken out
    expect(after.web.map((w) => [w.key, w.cited])).toEqual([['w1', true]]);
    expect(after.items.map((i) => [i.key, i.cited])).toEqual([['n1', false]]);
    // a second edit keeps the first original, not the first edit
    await dbResearch.editReport(id, ana, '## Answer\nSecond version, no citations at all.');
    expect((await dbResearch.get(id, ana))!.report!.original).toBe(before.text);
  });

  it('puts the model’s text back, with its citations, and forgets the edit', async () => {
    const id = await finishedRun();
    const before = (await dbResearch.get(id, ana))!.report!;
    await dbResearch.editReport(id, ana, '## Answer\nSomething entirely different here.');
    expect(await dbResearch.restoreReport(id, ana)).toEqual({ removed: 0, misplaced: 0 });
    const after = (await dbResearch.get(id, ana))!.report!;
    expect(after).toEqual(before);
    expect(after.original).toBeUndefined();
    expect(await dbResearch.restoreReport(id, ana)).toBe('no_original'); // nothing left to undo
  });

  it('refuses someone else, says when the text is the same, and when the run has no finished report', async () => {
    const id = await finishedRun();
    const text = (await dbResearch.get(id, ana))!.report!.text;
    expect(await dbResearch.editReport(id, bob, 'A text of more than twenty characters.')).toBe('forbidden');
    expect(await dbResearch.editReport(id, root, 'An administrator may edit it as well.')).toEqual({
      removed: 0,
      misplaced: 0,
    });
    expect(await dbResearch.editReport(id, ana, (await dbResearch.get(id, ana))!.report!.text)).toBe('unchanged');
    expect(await dbResearch.editReport(99, ana, text)).toBe('unknown');
    const queued = (await dbResearch.create('Still queued?', 7, 'auto', ana))!.id;
    expect(await dbResearch.editReport(queued, ana, 'A text of more than twenty characters.')).toBe('not_done');
  });

  it('a run made before this existed (no recorded asker) can only be edited by an administrator', async () => {
    const id = await finishedRun();
    await sql`UPDATE research_runs SET created_by = NULL WHERE id = ${id}`;
    expect(await dbResearch.editReport(id, ana, 'A text of more than twenty characters.')).toBe('forbidden');
    expect(await dbResearch.editReport(id, root, 'A text of more than twenty characters.')).toEqual({
      removed: 0,
      misplaced: 0,
    });
  });
});

describe("the person's document", () => {
  it('a run made with a document keeps it as its draft, and a save while it waits replaces it; the run does not send every version', async () => {
    const { id } = (await dbResearch.create(
      'Is this text about METR right?',
      7,
      'supervised',
      ana,
      'METR changed its tasks.',
    ))!;
    expect(await sql`SELECT kind, args->>'text' AS text FROM research_commands WHERE run_id = ${id}`).toMatchObject([
      { kind: 'draft', text: 'METR changed its tasks.' },
    ]);
    expect((await dbResearch.get(id, ana))!.session!.draft).toBe('METR changed its tasks.');
    // only a session that waits takes a new draft
    expect(await dbResearch.command(id, ana, { kind: 'draft', text: 'Edited.' })).toBe('not_waiting');
    const waiting = await waitingSession();
    expect((await dbResearch.get(waiting, ana))!.session!.draft).toBeNull();
    expect(await dbResearch.command(waiting, ana, { kind: 'draft', text: 'My own text.' })).toBe('ok');
    expect(await dbResearch.command(waiting, bob, { kind: 'draft', text: 'Not mine.' })).toBe('forbidden');
    const session = (await dbResearch.get(waiting, ana))!.session!;
    expect(session.draft).toBe('My own text.');
    expect(session.commands.filter((c) => c.kind === 'draft').map((c) => c.args)).toEqual([{ chars: 12 }]);
    expect(await dbResearch.command(waiting, ana, { kind: 'draft', text: '' })).toBe('ok'); // emptied: no draft any more
    expect((await dbResearch.get(waiting, ana))!.session!.draft).toBeNull();
  });

  it('a run made without a document has no draft command', async () => {
    const { id } = (await dbResearch.create('What is known about METR?', 7, 'supervised', ana))!;
    expect((await sql`SELECT 1 FROM research_commands WHERE run_id = ${id}`).length).toBe(0);
  });
});

describe('questions asked about a run', () => {
  it('queues a question on a finished run, reads it back with the run, and takes one at a time', async () => {
    const id = await finishedRun();
    const first = await dbResearch.askQuestion(id, ana, 'Which claims have only one source?');
    expect(first).toEqual({ questionId: 1 });
    const run = (await dbResearch.get(id, ana))!;
    expect(run.questions).toMatchObject([
      {
        id: 1,
        question: 'Which claims have only one source?',
        status: 'queued',
        answer: null,
        askedBy: 'Ana Ruiz',
        removed: 0,
        costUsd: 0,
      },
    ]);
    expect(await dbResearch.askQuestion(id, ana, 'And a second one while the first waits?')).toBe('busy');
    await sql`UPDATE research_questions SET status = 'done', answer = 'None.' WHERE id = 1`;
    expect(await dbResearch.askQuestion(id, ana, 'And a second one after the first?')).toEqual({ questionId: 2 });
  });

  it('refuses someone else, an unknown run, and a run with nothing to answer from; an administrator may ask', async () => {
    const id = await finishedRun();
    expect(await dbResearch.askQuestion(id, bob, 'Who else could ask this?')).toBe('forbidden');
    expect(await dbResearch.askQuestion(99, ana, 'Is there such a run?')).toBe('unknown');
    const queued = (await dbResearch.create('Still queued?', 7, 'auto', ana))!.id;
    expect(await dbResearch.askQuestion(queued, ana, 'Can I ask before it is done?')).toBe('not_askable');
    expect(await dbResearch.askQuestion(id, root, 'An administrator asks this one.')).toEqual({ questionId: 1 });
  });

  it('a session that waits can be asked, and the questions stop at RESEARCH.answerMaxQuestions', async () => {
    const id = await waitingSession();
    expect(await dbResearch.askQuestion(id, ana, 'Where does lead one come from?')).toEqual({ questionId: 1 });
    await sql`UPDATE research_questions SET status = 'done', answer = 'x' WHERE run_id = ${id}`;
    for (let i = 1; i < RESEARCH.answerMaxQuestions; i++) {
      await sql`INSERT INTO research_questions (run_id, question, status, answer, created_by) VALUES (${id}, ${`q${i}`}, 'done', 'x', 'ana@example.org')`;
    }
    expect(await dbResearch.askQuestion(id, ana, 'One more than allowed?')).toBe('too_many');
  });

  it('an answer is given to the main agent of a session that waits, once, and the run says which were', async () => {
    const id = await waitingSession();
    expect(await dbResearch.askQuestion(id, ana, 'Where does lead one come from?')).toEqual({ questionId: 1 });
    expect(await dbResearch.useAnswer(id, ana, 1)).toBe('not_ready'); // no answer yet
    await sql`UPDATE research_questions SET status = 'done', answer = 'From a comment.' WHERE id = 1`;
    expect(await dbResearch.useAnswer(id, bob, 1)).toBe('forbidden');
    expect(await dbResearch.useAnswer(id, ana, 2)).toBe('no_question');
    expect(await dbResearch.useAnswer(99, ana, 1)).toBe('unknown');
    const [before] = await sql<
      { n: number }[]
    >`SELECT jsonb_array_length(state->'messages')::int AS n FROM research_runs WHERE id = ${id}`;
    expect(await dbResearch.useAnswer(id, ana, 1)).toBe('ok');
    expect(await dbResearch.useAnswer(id, ana, 1)).toBe('ok'); // a second time changes nothing
    const [after] = await sql<{ n: number; last: string }[]>`
      SELECT jsonb_array_length(state->'messages')::int AS n, state->'messages'->-1->>'content' AS last FROM research_runs WHERE id = ${id}`;
    expect(after!.n).toBe(before!.n + 1);
    expect(after!.last).toContain('THEIR QUESTION: Where does lead one come from?');
    expect(after!.last).toContain('From a comment.');
    expect((await dbResearch.get(id, ana))!.questions).toMatchObject([{ id: 1, used: true }]);
  });

  it('an answer of a finished run cannot be given: there is no next round', async () => {
    const id = await finishedRun();
    await dbResearch.askQuestion(id, ana, 'Which claims have only one source?');
    await sql`UPDATE research_questions SET status = 'done', answer = 'None.' WHERE id = 1`;
    expect(await dbResearch.useAnswer(id, ana, 1)).toBe('not_waiting');
    expect((await dbResearch.get(id, ana))!.questions).toMatchObject([{ id: 1, used: false }]);
  });

  it('the questions go with the run (deleting the run deletes them)', async () => {
    const id = await finishedRun();
    await dbResearch.askQuestion(id, ana, 'Will this be deleted with the run?');
    await sql`DELETE FROM research_runs WHERE id = ${id}`;
    expect((await sql`SELECT 1 FROM research_questions WHERE run_id = ${id}`).length).toBe(0);
  });
});

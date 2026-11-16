// The research store on a real database: a run is made, listed, read, cancelled, and no more than RESEARCH.maxActive wait or work at once.
import { beforeEach, describe, expect, it } from 'vitest';
import { RESEARCH } from '../analyze/config';
import { client as sql } from '../store/db';
import { resetData } from '../test/db';
import { dbResearch, type Asker } from './research';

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

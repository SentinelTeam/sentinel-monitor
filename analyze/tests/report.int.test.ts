import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedQueue } from '../../test/analysis';
import { fake, resetFake } from '../../test/fake-llm';
import { LlmError } from '../lib/llm-error';
import { takeLease } from '../lib/queue';
import { ReportContent } from '../steps/report-schema';
import { reportDue, reportOnce } from '../steps/report';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const NOW = new Date('2026-10-08T07:00:00Z');

// n items in state 'ready', with a summary and desks.
async function ready(n: number, scopes: string[] = ['military']): Promise<number[]> {
  const ids = await seedQueue(n, 'ready');
  await sql`UPDATE analyzable_items SET summary = 'Summary of the item', importance = 8, scopes = ${scopes}::text[] WHERE id = ANY(${ids}::bigint[])`;
  return ids;
}
const states = async () => (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<Record<string, number>>((m, r) => ((m[r.state as string] = r.n as number), m), {});
const digests = async () => sql`SELECT id::int, date::text, content FROM digests`;

describe('report', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('stores one valid report and marks the items reported, in one go', async () => {
    await ready(3, ['military']);
    await ready(2, ['ai']);
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', items: 5 });
    expect(await states()).toEqual({ reported: 5 });

    const [d] = await digests();
    expect(d!.date).toBe('2026-10-08');
    const content = ReportContent.parse(d!.content); // validates every link too
    expect(content.summary).toBe('The day in brief.');
    expect(content.sections.map((s) => s.desk).sort()).toEqual(['ai', 'military']);
    expect(content.sections[0]!.desk).toBe('military'); // the fake reverses the order it was given: "ai, military" → military first
    expect(Object.keys(content.items)).toHaveLength(5);
    expect(content.top.length).toBeGreaterThan(0);
    // every item points at the digest, and the run is recorded
    expect((await sql`SELECT count(*)::int AS n FROM analyzable_items WHERE report_id = ${d!.id}`)[0]!.n).toBe(5);
    expect((await sql`SELECT pipeline, status FROM runs`)[0]).toMatchObject({ pipeline: 'report', status: 'done' });
    expect(Number((await sql`SELECT sum(cost_usd)::float AS c FROM llm_spend WHERE stage = 'report'`)[0]!.c)).toBeGreaterThan(0);
  });

  it('is not due once the day has a report, and a second run has nothing to do', async () => {
    await ready(2);
    expect(await reportDue(NOW)).toBe(true);
    await reportOnce('r1', { now: NOW });
    expect(await reportDue(NOW)).toBe(false);
    expect(await reportDue(new Date('2026-10-09T06:30:00Z'))).toBe(true); // the next day's report
    expect(await reportOnce('r1', { now: NOW })).toEqual({ status: 'nothing' });
  });

  it('waits for items still in stage 1 or 2 that were enqueued before the day ended, but not for ever', async () => {
    await ready(2);
    await seedQueue(1, 'pending_2'); // enqueued now (2026), before the 2030 day below ends
    const day = new Date('2030-10-08T07:00:00Z'); // an hour after the day ended
    expect(await reportDue(day)).toBe(false);
    expect(await reportDue(new Date('2030-10-08T07:59:00Z'))).toBe(false);
    expect(await reportDue(new Date('2030-10-08T08:00:00Z'))).toBe(true); // two hours after the end: goes without it
    await sql`UPDATE analyzable_items SET state = 'ready' WHERE state = 'pending_2'`;
    expect(await reportDue(day)).toBe(true); // nothing in flight any more
  });

  it('items enqueued after the day ended do not hold the report back', async () => {
    await ready(2);
    await seedQueue(1, 'pending_1'); // enqueued now: after the 2020 day below ended
    expect(await reportDue(new Date('2020-10-08T07:00:00Z'))).toBe(true);
  });

  it('a provider failure saves nothing: the items stay ready and the lease is released', async () => {
    await ready(3);
    fake.failures = [new LlmError('OpenRouter 503', 'provider')];
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'failed' });
    expect(await states()).toEqual({ ready: 3 });
    expect(await digests()).toHaveLength(0);
    expect((await sql`SELECT count(*)::int AS n FROM analysis_leases`)[0]!.n).toBe(0);
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done' }); // the next attempt works
  });

  it('the provider failing in the reduce step (after the sections) saves nothing either', async () => {
    await ready(2);
    fake.failures = [null, new LlmError('OpenRouter 503', 'provider')]; // the section answers, the summary fails
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'failed' });
    expect(await states()).toEqual({ ready: 2 });
    expect(await digests()).toHaveLength(0);
  });

  it('an unusable summary gives a report without it', async () => {
    await ready(2);
    fake.failures = [null, new LlmError('Answer did not match report_summary', 'answer')];
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done' });
    const content = ReportContent.parse((await digests())[0]!.content);
    expect(content.summary).toBe('');
    expect(content.top.length).toBeGreaterThan(0); // the default top is the first point of each desk
  });

  it('an unusable answer for a desk falls back to one point per item; the report is still made', async () => {
    await ready(3);
    fake.failures = [new LlmError('Answer did not match report_section', 'answer')];
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', items: 3, points: 3 });
    const content = ReportContent.parse((await digests())[0]!.content);
    expect(content.sections[0]!.points).toHaveLength(3);
  });

  it('items the model leaves out are still in the report', async () => {
    await ready(3);
    fake.sectionPoints = (refs) => [{ headline: 'Only one', text: 'T', items: [refs[0]!] }];
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', items: 3, points: 3 });
    expect(await states()).toEqual({ reported: 3 });
  });

  it('items with no desk go in "other"', async () => {
    await ready(2, []);
    await reportOnce('r1', { now: NOW });
    const content = ReportContent.parse((await digests())[0]!.content);
    expect(content.sections.map((s) => s.desk)).toEqual(['other']);
  });

  it('only one worker makes the report at a time', async () => {
    await ready(2);
    expect(await takeLease('report', 'someone-else', 600)).toBe(true);
    expect(await reportOnce('r1', { now: NOW })).toEqual({ status: 'busy' });
    expect(await states()).toEqual({ ready: 2 });
  });

  it('does not run when the daily cap is spent', async () => {
    await ready(2);
    await sql`INSERT INTO llm_spend (stage, model, cost_usd) VALUES ('stage1', 'm', 20)`;
    expect(await reportOnce('r1', { now: NOW, dailyCapUsd: 20 })).toEqual({ status: 'over-budget' });
  });

  it('items that are not ready are left alone', async () => {
    await seedQueue(2, 'pending_2');
    await ready(1);
    await reportOnce('r1', { now: NOW });
    expect(await states()).toEqual({ pending_2: 2, reported: 1 });
  });
});

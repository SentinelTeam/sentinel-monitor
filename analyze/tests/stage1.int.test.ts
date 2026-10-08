import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedQueue } from '../../test/analysis';
import { calls, fake, resetFake } from '../../test/fake-llm';
import { LlmError } from '../lib/llm-error';
import { QUEUE } from '../lib/queue';
import { stage1Once } from '../steps/stage1';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const states = async () => (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<Record<string, number>>((m, r) => ((m[r.state as string] = r.n as number), m), {});

describe('stage 1', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('sends relevant items on to stage 2 with their desks, and records the cost', async () => {
    await seedQueue(3);
    fake.scopes = ['military', 'country:TWN', 'not-a-desk'];
    expect(await stage1Once('w1')).toBe(3);
    expect(await states()).toEqual({ pending_2: 3 });
    const [row] = await sql`SELECT scopes, score_1, model_1, prompt_1, lease_owner FROM analyzable_items LIMIT 1`;
    expect(row).toMatchObject({ scopes: ['military', 'country:TWN'], score_1: 8, lease_owner: null }); // the unknown desk is dropped
    expect(Number((await sql`SELECT sum(cost_usd)::float AS c FROM llm_spend`)[0]!.c)).toBeCloseTo(0.001);
  });

  it('rejects irrelevant items and low scores, keeping the label', async () => {
    await seedQueue(2);
    fake.relevant = false;
    fake.score = 1;
    await stage1Once('w1');
    expect(await states()).toEqual({ rejected_1: 2 });
    expect((await sql`SELECT reason_1 FROM analyzable_items LIMIT 1`)[0]!.reason_1).toBe('test');
  });

  it('does nothing when the queue is empty', async () => {
    expect(await stage1Once('w1')).toBe(0);
    expect(calls.triage_labels ?? 0).toBe(0);
  });

  it('a provider failure gives the items back and counts nothing', async () => {
    await seedQueue(3);
    fake.failures = [new LlmError('OpenRouter 429', 'provider')];
    await stage1Once('w1');
    expect(await states()).toEqual({ pending_1: 3 });
    expect((await sql`SELECT max(attempts)::int AS a FROM analyzable_items`)[0]!.a).toBe(0);
    expect(await stage1Once('w2')).toBe(0); // backing off: nothing claimable yet
    await sql`UPDATE analyzable_items SET lease_expires_at = now() - interval '1 second'`;
    expect(await stage1Once('w2')).toBe(3); // and then it works
    expect(await states()).toEqual({ pending_2: 3 });
  });

  it('a bad answer counts an attempt and the third makes the items failed', async () => {
    await seedQueue(2);
    for (let i = 1; i <= QUEUE.maxAttempts; i++) {
      await sql`UPDATE analyzable_items SET lease_expires_at = NULL`;
      fake.failures = [new LlmError('Answer did not match triage_labels', 'answer')];
      await stage1Once('w1');
      expect((await sql`SELECT max(attempts)::int AS a FROM analyzable_items`)[0]!.a).toBe(i);
    }
    expect(await states()).toEqual({ failed: 2 });
    expect((await sql`SELECT last_error FROM analyzable_items LIMIT 1`)[0]!.last_error).toContain('did not match');
  });

  it('stops claiming when the daily cap is spent', async () => {
    await seedQueue(2);
    await sql`INSERT INTO llm_spend (stage, model, cost_usd) VALUES ('stage1', 'm', 5)`;
    expect(await stage1Once('w1', 5)).toBe(0);
    expect(await states()).toEqual({ pending_1: 2 });
    expect(await stage1Once('w1', 50)).toBe(2); // a higher cap, or none, lets it run
  });

  it('two workers at once never process the same item', async () => {
    await seedQueue(75);
    const [a, b, c] = await Promise.all([stage1Once('w1'), stage1Once('w2'), stage1Once('w3')]);
    expect([a, b, c]).toEqual([25, 25, 25]); // three batches, none shared
    expect(calls.triage_labels).toBe(3);
    expect(await states()).toEqual({ pending_2: 75 });
  });
});

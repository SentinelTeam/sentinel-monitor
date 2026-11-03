import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread, seedQueue, seedRedditThread } from '../../test/analysis';
import { calls, fake, last, resetFake } from '../../test/fake-llm';
import { LlmError } from '../lib/llm-error';
import { PIPELINE } from '../config';
import { QUEUE } from '../lib/queue';
import { stage1Once } from '../steps/stage1';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const states = async () =>
  (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<Record<string, number>>(
    (m, r) => ((m[r.state as string] = r.n as number), m),
    {},
  );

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

  it('asks the model once per attempt: the queue counts the bad answers, so the call does not retry them too', async () => {
    await seedQueue(1);
    await stage1Once('w1');
    expect(last.answerTries).toBe(PIPELINE.answerTries);
    expect(PIPELINE.answerTries).toBe(1);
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

  describe('comments', () => {
    // A subreddit, a post (in `postState`) and `n` comments on it, all pending_1. The comments are long (100 characters or more): short ones under a
    // rejected post are skipped by the rule tested at the end of this file, and these tests are about how a comment is scored.
    async function seedThread(postState: string, n: number) {
      const [sub] = await sql<
        { id: number }[]
      >`INSERT INTO reddit_subreddits (name, discovered_via) VALUES (${`s${Math.random()}`}, 'test') RETURNING id::int`;
      const [post] = await sql<{ id: number }[]>`
        INSERT INTO reddit_posts (external_id, title, permalink, content_hash, published_at, subreddit_id)
        VALUES (${`p${Math.random()}`}, 'Convoy seen crossing the border', '/r/x/1', 'h', now(), ${sub!.id}) RETURNING id::int`;
      await sql`INSERT INTO analyzable_items (kind, reddit_post_id, state) VALUES ('reddit_post', ${post!.id}, ${postState})`;
      for (let i = 0; i < n; i++) {
        const [c] = await sql<{ id: number }[]>`
          INSERT INTO reddit_comments (external_id, post_id, parent_external_id, body, content_hash, published_at)
          VALUES (${`c${Math.random()}`}, ${post!.id}, 't3_x', ${`Eyewitness: about forty trucks passed the crossing near the northern checkpoint early this morning and kept heading south, number ${i}`}, 'h', now()) RETURNING id::int`;
        await sql`INSERT INTO analyzable_items (kind, reddit_comment_id, state) VALUES ('reddit_comment', ${c!.id}, 'pending_1')`;
      }
    }
    const commentStates = async () =>
      (
        await sql`SELECT state, count(*)::int AS n FROM analyzable_items WHERE kind = 'reddit_comment' GROUP BY state`
      ).reduce<Record<string, number>>((m, r) => ((m[r.state as string] = r.n as number), m), {});

    it('a middling comment goes on to stage 2 only when its post is in play', async () => {
      fake.score = 6;
      await seedThread('pending_2', 3);
      await stage1Once('w1');
      expect(await commentStates()).toEqual({ pending_2: 3 });
    });

    it('a middling comment under a post that did not pass is rejected, a score of its own passes', async () => {
      await seedThread('rejected_1', 3);
      fake.score = 6;
      await stage1Once('w1');
      expect(await commentStates()).toEqual({ rejected_1: 3 });
      await sql`UPDATE analyzable_items SET state = 'pending_1' WHERE kind = 'reddit_comment'`;
      fake.score = 8;
      await stage1Once('w1');
      expect(await commentStates()).toEqual({ pending_2: 3 });
    });
  });
});

describe('stage 1, 4chan posts', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });
  const chanStates = async () =>
    (
      await sql`SELECT c.is_op, q.state FROM analyzable_items q JOIN chan_posts c ON c.id = q.chan_post_id ORDER BY c.post_no`
    ).map((r) => [r.is_op, r.state]);

  it('judges a first post alone, as soon as it is queued, and records which prompts judged it', async () => {
    await seedChanThread({ queue: { op: 'pending_1', replies: 'skipped' } });
    expect(await stage1Once('w1')).toBe(1);
    expect(await chanStates()).toEqual([[true, 'pending_2']]);
    expect((await sql`SELECT kind, prompt_1 FROM analyzable_items`)[0]).toMatchObject({
      kind: 'chan_post',
      prompt_1: 'triage.v1+triage-chan.v1',
    });
  });

  it('tells the model what 4chan is, in the prompt of a 4chan batch and in no other', async () => {
    await seedChanThread({ queue: { op: 'pending_1', replies: 'skipped' } });
    await stage1Once('w1');
    expect(last.system).toMatch(/4chan, an anonymous imageboard/);
    await seedQueue(1);
    await stage1Once('w1'); // news: the next kind
    expect(last.system).not.toMatch(/4chan/);
  });

  it('shows a thread’s replies under its first post when both are in the batch', async () => {
    await seedChanThread({
      subject: 'Anthropic weights thread',
      queue: { op: 'pending_1', replies: 'pending_1' },
      replies: [{ text: 'It is real, the hash matches the one from the lab.' }],
    });
    await stage1Once('w1');
    expect(last.user).toMatch(
      /\[x\d+\] 4chan thread · 4chan\/g · \d{4}-\d\d-\d\d\nTITLE: Anthropic weights thread\nTEXT: The opening post/,
    );
    expect(last.user).toMatch(/\n {2}\[x\d+\] reply on x\d+ · 4chan\/g/);
    expect(last.user).not.toMatch(/context only/); // the first post is there, no header needed
  });

  it('gives a reply whose first post is not in the batch the thread as context, and the post it answers', async () => {
    const t = await seedChanThread({
      subject: 'Anthropic weights thread',
      op: 'Somebody posted a torrent of a lab model.',
      replies: [{ text: 'The hash does not match the lab’s blog post, this is fake.' }],
    });
    // a second reply that answers the first one
    const [first] = t.postNos.slice(1);
    await seedChanThread({ subject: null, op: null }); // another thread, so ids do not line up by accident
    const [r] = await sql<{ id: number }[]>`
      INSERT INTO chan_posts (external_id, published_at, collected_at, board, thread_no, post_no, is_op, thread_subject, body)
      VALUES (${`g/${first! + 500}`}, now(), now(), 'g', ${t.postNos[0]!}, ${first! + 500}, false, 'Anthropic weights thread', ${`>>${first}\nNo, it matches, I checked it myself against the release.`}) RETURNING id::int`;
    await sql`INSERT INTO analyzable_items (kind, chan_post_id, state) VALUES ('chan_post', ${r!.id}, 'pending_1')`;
    await sql`INSERT INTO analyzable_items (kind, chan_post_id, state) VALUES ('chan_post', ${t.replyIds[0]!}, 'pending_1')`;
    await stage1Once('w1');
    expect(last.user).toMatch(
      new RegExp(
        `\\[x${t.opId}\\] context only, do not label · 4chan/g · TITLE: Anthropic weights thread · Somebody posted a torrent of a lab model\\.`,
      ),
    );
    expect(last.user).toContain(`REPLYING TO: The hash does not match the lab’s blog post, this is fake.`);
  });

  describe('replies', () => {
    it('a middling reply goes on to stage 2 only when its thread’s first post is in play', async () => {
      fake.score = 6;
      await seedChanThread({
        queue: { op: 'pending_2', replies: 'pending_1' },
        replies: [
          { text: 'A reply with a concrete detail about the build.' },
          { text: 'Another reply with a concrete detail, too.' },
        ],
      });
      await stage1Once('w1');
      expect(await chanStates()).toEqual([
        [true, 'pending_2'],
        [false, 'pending_2'],
        [false, 'pending_2'],
      ]);
    });

    it('a middling reply under a first post that did not pass is rejected, a score of its own passes', async () => {
      fake.score = 6;
      await seedChanThread({
        queue: { op: 'rejected_1', replies: 'pending_1' },
        replies: [{ text: 'A reply with a concrete detail about the build.' }],
      });
      await stage1Once('w1');
      expect(await chanStates()).toEqual([
        [true, 'rejected_1'],
        [false, 'rejected_1'],
      ]);
      await sql`UPDATE analyzable_items SET state = 'pending_1' WHERE state = 'rejected_1' AND chan_post_id IN (SELECT id FROM chan_posts WHERE NOT is_op)`;
      fake.score = 8;
      await stage1Once('w1');
      expect(await chanStates()).toEqual([
        [true, 'rejected_1'],
        [false, 'pending_2'],
      ]);
    });

    it('a first post that was ruled out (a picture) does not put its replies in play', async () => {
      fake.score = 6;
      await seedChanThread({
        op: null,
        subject: null,
        queue: { op: 'skipped', replies: 'pending_1' },
        replies: [{ text: 'A reply with a concrete detail about the build.' }],
      });
      await stage1Once('w1');
      expect(await chanStates()).toEqual([
        [true, 'skipped'],
        [false, 'rejected_1'],
      ]);
    });
  });

  it('does not change what happens to a Reddit comment', async () => {
    await seedQueue(2);
    expect(await stage1Once('w1')).toBe(2);
    expect(await sql`SELECT state FROM analyzable_items`).toEqual([{ state: 'pending_2' }, { state: 'pending_2' }]);
  });
});

describe('stage 1: short comments under a rejected post', () => {
  const longComment =
    'The ministry confirmed the strike on the depot and said that repairs would take several weeks, adding details on the casualties.';
  const rule = PIPELINE.commentPrefilter;
  const original = { ...rule };

  beforeEach(async () => {
    await resetData();
    resetFake();
    Object.assign(rule, original);
  });
  afterEach(() => void Object.assign(rule, original));

  const stateOf = async (id: number) =>
    (await sql`SELECT state, skip_reason, relevant, score_1, lease_owner FROM analyzable_items WHERE id = ${id}`)[0]!;

  it('skips a short comment under a rejected post without asking the model, and asks about the long one', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: 'lol this is crazy' }, { text: longComment }],
    });
    expect(await stage1Once('w1')).toBe(2); // both were handled
    expect(await stateOf(t.commentQueueIds[0]!)).toMatchObject({
      state: 'skipped',
      skip_reason: 'post-rejected-short',
      relevant: null,
      lease_owner: null,
    });
    expect(await stateOf(t.commentQueueIds[1]!)).toMatchObject({ state: 'pending_2', skip_reason: null });
    expect(last.user).toContain(`[c${t.commentIds[1]}]`);
    expect(last.user).not.toContain(`[c${t.commentIds[0]}]`);
    expect(calls.triage_labels).toBe(1);
  });

  it('makes no model call at all when every comment is skipped', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: 'ok' }, { text: 'same' }, { text: 'wow' }],
    });
    expect(await stage1Once('w1')).toBe(3);
    expect(await states()).toEqual({ rejected_1: 1, skipped: 3 });
    expect(calls.triage_labels ?? 0).toBe(0);
    expect(t.commentQueueIds).toHaveLength(3);
  });

  it('asks about a short comment when its post passed stage 1', async () => {
    await seedRedditThread({ postState: 'pending_2', comments: [{ text: 'short one' }] });
    await stage1Once('w1');
    expect(await states()).toEqual({ pending_2: 2 });
  });

  it('asks about a short comment when its post has no verdict yet', async () => {
    await seedRedditThread({ comments: [{ text: 'short one' }] });
    await stage1Once('w1');
    expect(await states()).toEqual({ pending_2: 1 });
    expect(calls.triage_labels).toBe(1);
  });

  it('asks anyway about every auditEvery-th comment it would skip', async () => {
    rule.auditEvery = 2;
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: 'd' }],
    });
    await stage1Once('w1');
    for (const id of t.commentQueueIds) {
      expect((await stateOf(id)).state).toBe(id % 2 === 0 ? 'pending_2' : 'skipped');
    }
  });

  it('does nothing when switched off', async () => {
    rule.enabled = false;
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: 'lol' }] });
    await stage1Once('w1');
    expect(await states()).toEqual({ rejected_1: 1, pending_2: 1 });
  });

  it('skips a comment older than the limit whatever its post says, and asks about a recent one', async () => {
    const t = await seedRedditThread({
      postState: 'pending_2', // the post passed: the short-comment rule would not apply
      comments: [
        { text: longComment, ageHours: 30 },
        { text: longComment, ageHours: 2 },
      ],
    });
    expect(await stage1Once('w1')).toBe(2);
    expect(await stateOf(t.commentQueueIds[0]!)).toMatchObject({
      state: 'skipped',
      skip_reason: 'stale-comment',
      relevant: null,
    });
    expect((await stateOf(t.commentQueueIds[1]!)).state).toBe('pending_2');
    expect(last.user).toContain(`[c${t.commentIds[1]}]`);
    expect(last.user).not.toContain(`[c${t.commentIds[0]}]`);
  });

  it('makes no model call when every comment is too old, and does nothing when the limit is off', async () => {
    const t = await seedRedditThread({ postState: 'pending_2', comments: [{ text: longComment, ageHours: 40 }] });
    await stage1Once('w1');
    expect(calls.triage_labels ?? 0).toBe(0);
    expect((await stateOf(t.commentQueueIds[0]!)).skip_reason).toBe('stale-comment');
    await resetData();
    const maxAge = PIPELINE.commentMaxAgeHours;
    PIPELINE.commentMaxAgeHours = 0;
    try {
      const u = await seedRedditThread({ postState: 'pending_2', comments: [{ text: longComment, ageHours: 40 }] });
      await stage1Once('w1');
      expect((await stateOf(u.commentQueueIds[0]!)).state).toBe('pending_2');
    } finally {
      PIPELINE.commentMaxAgeHours = maxAge;
    }
  });

  it('a skipped comment is not claimed again, and the limit is the trimmed length', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: `   ${'x'.repeat(99)}   ` }, { text: 'y'.repeat(100) }],
    });
    await stage1Once('w1');
    expect((await stateOf(t.commentQueueIds[0]!)).state).toBe('skipped'); // 99 characters once trimmed
    expect((await stateOf(t.commentQueueIds[1]!)).state).toBe('pending_2'); // 100: asked
    expect(await stage1Once('w2')).toBe(0);
  });
});

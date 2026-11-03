import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread, seedQueue } from '../../test/analysis';
import { fake, last, resetFake } from '../../test/fake-llm';
import { PIPELINE } from '../config';
import { LlmError } from '../lib/llm-error';
import { stage2Once } from '../steps/stage2';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const states = async () =>
  (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<Record<string, number>>(
    (m, r) => ((m[r.state as string] = r.n as number), m),
    {},
  );

describe('stage 2', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('makes important items ready, with a summary and what the model saw', async () => {
    await seedQueue(1, 'pending_2');
    expect(await stage2Once('w1')).toBe(1);
    expect(await states()).toEqual({ ready: 1 });
    const [row] = await sql`SELECT summary, importance, text_chars, model_2, prompt_2, old_news FROM analyzable_items`;
    expect(row).toMatchObject({
      summary: 'A short summary of the article.',
      importance: 8,
      prompt_2: 'review.v2',
      old_news: false,
    });
    expect(row!.text_chars).toBe('Details of the report.'.length);
  });

  it('asks the model once per attempt: the queue counts the bad answers, so the call does not retry them too', async () => {
    await seedQueue(1, 'pending_2');
    await stage2Once('w1');
    expect(last.answerTries).toBe(PIPELINE.answerTries);
    expect(PIPELINE.answerTries).toBe(1);
  });

  it('rejects items below the importance threshold, keeping the summary and the reason', async () => {
    await seedQueue(1, 'pending_2');
    fake.importance = PIPELINE.stage2Pass - 1;
    await stage2Once('w1');
    expect(await states()).toEqual({ rejected_2: 1 });
    expect((await sql`SELECT summary FROM analyzable_items`)[0]!.summary).toBeTruthy();
  });

  it('rejects an item the model calls old, whatever its importance, keeping the summary and the flag', async () => {
    await seedQueue(1, 'pending_2');
    fake.importance = 9;
    fake.oldNews = true;
    await stage2Once('w1');
    expect(await states()).toEqual({ rejected_2: 1 });
    expect((await sql`SELECT summary, importance, old_news FROM analyzable_items`)[0]).toMatchObject({
      summary: 'A short summary of the article.',
      importance: 9,
      old_news: true,
    });
  });

  it('sends the full text, cut at the configured length', async () => {
    const [id] = await seedQueue(1, 'pending_2');
    await sql`UPDATE news_articles SET body = ${'x'.repeat(PIPELINE.stage2Chars + 5000)} WHERE id = (SELECT news_article_id FROM analyzable_items WHERE id = ${id!})`;
    await stage2Once('w1');
    expect(last.user.length).toBeLessThan(PIPELINE.stage2Chars + 600);
    expect(last.user).toContain('x'.repeat(1000));
    expect((await sql`SELECT text_chars FROM analyzable_items`)[0]!.text_chars).toBe(PIPELINE.stage2Chars);
  });

  it('a provider failure gives the item back and counts nothing', async () => {
    await seedQueue(1, 'pending_2');
    fake.failures = [new LlmError('OpenRouter 503', 'provider')];
    await stage2Once('w1');
    expect(await states()).toEqual({ pending_2: 1 });
    expect((await sql`SELECT attempts FROM analyzable_items`)[0]!.attempts).toBe(0);
  });

  it('does not touch items that are not waiting for stage 2', async () => {
    await seedQueue(2, 'pending_1');
    expect(await stage2Once('w1')).toBe(0);
    expect(await states()).toEqual({ pending_1: 2 });
  });
});

describe('stage 2, 4chan posts', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('reads a first post with its subject, and records which prompts judged it', async () => {
    await seedChanThread({ subject: 'Anthropic weights thread', queue: { op: 'pending_2', replies: 'skipped' } });
    expect(await stage2Once('w1')).toBe(1);
    expect(last.user).toMatch(
      /\[x\d+\] 4chan thread · 4chan\/g · \d{4}-\d\d-\d\d\nTITLE: Anthropic weights thread\nTEXT: The opening post/,
    );
    expect(last.system).toMatch(/anonymous imageboard/);
    expect((await sql`SELECT state, prompt_2 FROM analyzable_items`)[0]).toMatchObject({
      state: 'ready',
      prompt_2: 'review.v2+review-chan.v1',
    });
  });

  it('reads a reply with its thread and the post it answers', async () => {
    const t = await seedChanThread({
      subject: 'Anthropic weights thread',
      op: 'Somebody posted a torrent of a lab model.',
      replies: [{ text: 'It is a fake, the hash differs from the lab.' }],
    });
    const answered = t.postNos[1]!;
    const [r] = await sql<{ id: number }[]>`
      INSERT INTO chan_posts (external_id, published_at, collected_at, board, thread_no, post_no, is_op, thread_subject, body)
      VALUES (${`g/${answered + 500}`}, now(), now(), 'g', ${t.postNos[0]!}, ${answered + 500}, false, 'Anthropic weights thread', ${`>>${answered}\nI checked it against the release, it matches.`}) RETURNING id::int`;
    await sql`INSERT INTO analyzable_items (kind, chan_post_id, state) VALUES ('chan_post', ${r!.id}, 'pending_2')`;
    await stage2Once('w1');
    expect(last.user).toMatch(
      /\[x\d+\] 4chan reply on x\d+ · 4chan\/g · \d{4}-\d\d-\d\d\nON THREAD: Anthropic weights thread · Somebody posted a torrent of a lab model\.\nREPLYING TO: It is a fake, the hash differs from the lab\.\nTEXT: >>\d+\nI checked it against the release/,
    );
  });

  it('does not add the 4chan paragraph for other kinds', async () => {
    await seedQueue(1, 'pending_2');
    await stage2Once('w1');
    expect(last.system).not.toMatch(/4chan/);
  });
});

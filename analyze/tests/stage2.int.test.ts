import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedQueue } from '../../test/analysis';
import { fake, last, resetFake } from '../../test/fake-llm';
import { PIPELINE } from '../config';
import { LlmError } from '../lib/llm-error';
import { stage2Once } from '../steps/stage2';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const states = async () => (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<Record<string, number>>((m, r) => ((m[r.state as string] = r.n as number), m), {});

describe('stage 2', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('makes important items ready, with a summary and what the model saw', async () => {
    await seedQueue(1, 'pending_2');
    expect(await stage2Once('w1')).toBe(1);
    expect(await states()).toEqual({ ready: 1 });
    const [row] = await sql`SELECT summary, importance, text_chars, model_2, prompt_2 FROM analyzable_items`;
    expect(row).toMatchObject({ summary: 'A short summary of the article.', importance: 8, prompt_2: 'review.v1' });
    expect(row!.text_chars).toBe('Details of the report.'.length);
  });

  it('rejects items below the importance threshold, keeping the summary and the reason', async () => {
    await seedQueue(1, 'pending_2');
    fake.importance = PIPELINE.stage2Pass - 1;
    await stage2Once('w1');
    expect(await states()).toEqual({ rejected_2: 1 });
    expect((await sql`SELECT summary FROM analyzable_items`)[0]!.summary).toBeTruthy();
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

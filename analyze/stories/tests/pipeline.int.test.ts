// Whole runs, with the LLM faked (test/fake-llm.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calls, resetFake } from '../../../test/fake-llm';
import { resetData } from '../../../test/db';
import { client as sql } from '../../../store/db';
import { runAnalysis, type RunOptions } from '../pipeline';

vi.mock('../../lib/openrouter', () => import('../../../test/fake-llm'));

const opts: RunOptions = { sinceMinutes: 10, maxItems: 100, maxCostUsd: 5, dailyCapUsd: 100 };

async function seedNews(n: number) {
  for (let i = 1; i <= n; i++) {
    await sql`INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
              VALUES (${'n' + i}, 'rss:test', ${'PLA vessels reported near Kinmen, report ' + i}, 'Details of the report.',
                      now() - interval '5 minutes', now() - interval '1 minute', 'kept')`;
  }
}

const count = async (table: string) => Number((await sql.unsafe(`SELECT count(*) AS n FROM ${table}`))[0]!.n);

describe('runAnalysis', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('labels, attaches and summarizes new items in one run', async () => {
    await seedNews(3);
    const out = await runAnalysis(opts);
    expect(out.status).toBe('done');
    expect(await count('item_labels')).toBe(3);
    expect(await count('stories')).toBe(1);
    expect(await count('story_items')).toBe(3);
    expect((await sql`SELECT title FROM stories`)[0]!.title).toBe('Updated title');
  });

  it('runs with no cost cap and no daily cap when none is given', async () => {
    await seedNews(3);
    const out = await runAnalysis({ sinceMinutes: 10, maxItems: 100 });
    expect(out.status).toBe('done');
    expect(await count('story_items')).toBe(3);
    expect((out as { counts: Record<string, number> }).counts.stopped_by_cost_cap).toBeUndefined();
  });

  it('re-running the window of a failed run does not pay for triage again or duplicate stories', async () => {
    await seedNews(3);
    const first = await runAnalysis(opts);
    expect(first.status).toBe('done');
    // As if the run had crashed after attaching: the window is not marked finished.
    await sql`UPDATE runs SET status = 'failed' WHERE id = ${(first as { runId: number }).runId}`;
    resetFake();

    const second = await runAnalysis(opts);
    expect(second.status).toBe('done');
    expect(calls.triage_labels ?? 0).toBe(0); // labels from the failed run are reused
    expect(calls.story_assignments ?? 0).toBe(0); // items already in a story are not attached again
    expect(await count('stories')).toBe(1);
    expect(await count('story_items')).toBe(3);
  });
});

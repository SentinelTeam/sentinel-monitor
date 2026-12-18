// Forecasts of the questions against a real database, with a scripted forecaster: which questions are asked, what is stored, and when.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { type Ask, type Forecaster, forecastVersionOnce } from '../forecast/versions';

const NOW = new Date('2026-12-18T15:00:00Z');

async function run(backfilled = false): Promise<number> {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('weekly', now(), now(), 'done') RETURNING id::int`;
  const [w] = await sql<{ id: number }[]>`
    INSERT INTO weekly_digests (week_end, run_id, content) VALUES ('2026-12-11', ${r!.id}, '{}'::jsonb) RETURNING id::int`;
  const [f] = await sql<{ id: number }[]>`
    INSERT INTO forecast_runs (weekly_digest_id, status, backfilled, model) VALUES (${w!.id}, 'done', ${backfilled}, 'm')
    RETURNING id::int`;
  return f!.id;
}
async function question(runId: number, title: string, over: { kept?: boolean; createdAt?: string } = {}): Promise<number> {
  const [q] = await sql<{ id: number }[]>`
    INSERT INTO forecast_questions (run_id, storyline_id, storyline_headline, origin, title, background, window_start, deadline,
      resolution, sources, used, problems, kept, text_hash, created_at)
    VALUES (${runId}, 'military.1', 'A storyline', 'pipeline', ${title}, 'The background, which no version may read.', '2026-12-18',
      '2027-01-20', 'Yes if it happens. No otherwise.', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, ${over.kept ?? true}, ${`hash of ${title}`},
      ${over.createdAt ?? NOW.toISOString()}::timestamptz)
    RETURNING id::int`;
  return q!.id;
}
// A forecaster that answers every question with these runs, and keeps what it was asked.
function scripted(values: number[], asked: Ask[] = []): Forecaster {
  return async (ask) => {
    asked.push(ask);
    const sorted = [...values].sort((a, b) => a - b);
    return {
      forecasts: ask.questions.map((q) => ({
        id: q.id,
        probability: values.length ? sorted[Math.floor(sorted.length / 2)]! : null,
        low: values.length ? sorted[0]! : null,
        high: values.length ? sorted.at(-1)! : null,
        runs: values.map((probability) => ({ probability, rationale: 'Because.' })),
        research: '',
        costUsd: 0.02,
        errors: [],
      })),
    };
  };
}
const stored = () =>
  sql<{ questionId: number; version: number; probability: number; low: number; high: number; runs: unknown[] }[]>`
    SELECT question_id::int AS "questionId", version::int, probability::float8, low::float8, high::float8, runs
    FROM question_forecasts ORDER BY id`;

describe('forecasts of the questions', () => {
  beforeEach(resetData);

  it('forecasts the kept questions written today, without their background, and stores the forecast with its runs', async () => {
    const r = await run();
    const kept = await question(r, 'Will the ceasefire be signed?');
    await question(r, 'A question the verifier dropped', { kept: false });
    const asked: Ask[] = [];
    const out = await forecastVersionOnce(1, { forecaster: scripted([10, 23, 50, 20, 30], asked), now: NOW });

    expect(out).toMatchObject({ status: 'done', asked: 1, stored: 1, failed: 0 });
    expect(asked[0]!.questions).toEqual([
      { id: kept, title: 'Will the ceasefire be signed?', resolution: 'Yes if it happens. No otherwise.', deadline: '2027-01-20' },
    ]);
    const rows = await stored();
    expect(rows).toMatchObject([{ questionId: kept, version: 1, probability: 23, low: 10, high: 50 }]);
    expect(rows[0]!.runs).toHaveLength(5);
    const [spend] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM llm_spend WHERE stage = 'forecast'`;
    expect(spend!.n).toBe(1);
  });

  it('forecasts a question once: a second run finds nothing to do', async () => {
    await question(await run(), 'Will the ceasefire be signed?');
    await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW });
    expect(await forecastVersionOnce(1, { forecaster: scripted([90, 90, 90]), now: NOW })).toEqual({ status: 'nothing', version: 1 });
    expect(await stored()).toMatchObject([{ probability: 25 }]);
  });

  it('never forecasts a question written on an earlier day, or one of a backfilled run', async () => {
    await question(await run(), 'Written yesterday', { createdAt: '2026-12-17T23:59:00Z' });
    await question(await run(true), 'Written for a past week');
    expect(await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW })).toEqual({ status: 'nothing', version: 1 });
  });

  it('does not store a forecast with too few runs, so it can be asked again', async () => {
    await question(await run(), 'Will the ceasefire be signed?');
    expect(await forecastVersionOnce(1, { forecaster: scripted([20, 30]), now: NOW })).toMatchObject({ stored: 0, failed: 1 });
    expect(await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW })).toMatchObject({ stored: 1 });
  });

  it('refuses a version that is not written yet', async () => {
    await expect(forecastVersionOnce(2, { forecaster: scripted([20]), now: NOW })).rejects.toThrow('not written yet');
  });

  it('forecasts a question once per version: version 3 still asks a question that version 1 has answered', async () => {
    await question(await run(), 'Will the ceasefire be signed?');
    await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW });
    const asked: Ask[] = [];
    expect(await forecastVersionOnce(3, { forecaster: scripted([60, 65, 70], asked), now: NOW })).toMatchObject({ stored: 1 });
    expect(asked[0]).toMatchObject({ version: 3, researcher: 'openrouter/perplexity/sonar-pro' });
    expect((await stored()).map((r) => [r.version, r.probability])).toEqual([
      [1, 25],
      [3, 65],
    ]);
  });
});

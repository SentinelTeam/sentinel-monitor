// Forecasts of the questions against a real database, with a scripted forecaster: which questions are asked, what is stored, and when.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { findUntil } from '../forecast/monitor-report';
import { type Ask, type Forecaster, forecastVersionOnce } from '../forecast/versions';
import type { Found } from '../lib/lookup';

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
async function question(
  runId: number,
  title: string,
  over: { kept?: boolean; createdAt?: string } = {},
): Promise<number> {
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
        research: [q.monitor, ask.version === 3 || ask.version === 4 ? (q.web ?? 'A fresh web report.') : undefined]
          .filter(Boolean)
          .join(' + '),
        costUsd: 0.02,
        errors: [],
      })),
    };
  };
}
const stored = () =>
  sql<
    {
      questionId: number;
      version: number;
      probability: number;
      low: number;
      high: number;
      runs: unknown[];
      research: string;
      sources: unknown;
    }[]
  >`
    SELECT question_id::int AS "questionId", version::int, probability::float8, low::float8, high::float8, runs, research, sources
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
      {
        id: kept,
        title: 'Will the ceasefire be signed?',
        resolution: 'Yes if it happens. No otherwise.',
        deadline: '2027-01-20',
      },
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
    expect(await forecastVersionOnce(1, { forecaster: scripted([90, 90, 90]), now: NOW })).toEqual({
      status: 'nothing',
      version: 1,
    });
    expect(await stored()).toMatchObject([{ probability: 25 }]);
  });

  it('never forecasts a question written on an earlier day, or one of a backfilled run', async () => {
    await question(await run(), 'Written yesterday', { createdAt: '2026-12-17T23:59:00Z' });
    await question(await run(true), 'Written for a past week');
    expect(await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW })).toEqual({
      status: 'nothing',
      version: 1,
    });
  });

  it('does not store a forecast with too few runs, so it can be asked again', async () => {
    await question(await run(), 'Will the ceasefire be signed?');
    expect(await forecastVersionOnce(1, { forecaster: scripted([20, 30]), now: NOW })).toMatchObject({
      stored: 0,
      failed: 1,
    });
    expect(await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW })).toMatchObject({ stored: 1 });
  });

  it('forecasts a question once per version: version 3 still asks a question that version 1 has answered', async () => {
    await question(await run(), 'Will the ceasefire be signed?');
    await forecastVersionOnce(1, { forecaster: scripted([20, 25, 30]), now: NOW });
    const asked: Ask[] = [];
    expect(await forecastVersionOnce(3, { forecaster: scripted([60, 65, 70], asked), now: NOW })).toMatchObject({
      stored: 1,
    });
    expect(asked[0]).toMatchObject({ version: 3, researcher: 'openrouter/perplexity/sonar-pro' });
    expect((await stored()).map((r) => [r.version, r.probability])).toEqual([
      [1, 25],
      [3, 65],
    ]);
  });

  it('version 2 gives the forecaster the monitor’s report, written from what the monitor had when the question was written', async () => {
    const id = await question(await run(), 'Will the ceasefire be signed?', { createdAt: '2026-12-18T09:30:00Z' });
    const limits: Date[] = [];
    const asked: Ask[] = [];
    const out = await forecastVersionOnce(2, {
      forecaster: scripted([40, 45, 50], asked),
      report: async (q, until) => {
        limits.push(until);
        return {
          report: `What we have on: ${q.title} [n7]`,
          sources: [{ key: 'n7', what: 'rss:bbc · 2026-12-17 · Talks set' }],
        };
      },
      now: NOW,
    });
    expect(out).toMatchObject({ status: 'done', stored: 1 });
    expect(limits.map((d) => d.toISOString())).toEqual(['2026-12-18T09:30:00.000Z']);
    expect(asked[0]!.questions[0]).toMatchObject({
      id,
      monitor: 'What we have on: Will the ceasefire be signed? [n7]',
    });
    expect(asked[0]!.questions[0]!.web).toBeUndefined();
    expect(await stored()).toMatchObject([
      { version: 2, research: 'What we have on: Will the ceasefire be signed? [n7]', sources: [{ key: 'n7' }] },
    ]);
  });

  it('version 4 reads the very reports versions 2 and 3 read, and writes no new one', async () => {
    await question(await run(), 'Will the ceasefire be signed?');
    const report = async () => ({ report: 'The monitor’s report.', sources: [{ key: 'n7', what: 'an item' }] });
    await forecastVersionOnce(2, { forecaster: scripted([40, 45, 50]), report, now: NOW });
    await forecastVersionOnce(3, { forecaster: scripted([60, 65, 70]), now: NOW });
    const asked: Ask[] = [];
    await forecastVersionOnce(4, {
      forecaster: scripted([50, 55, 60], asked),
      report: async () => {
        throw new Error('version 4 must not write a second report');
      },
      now: NOW,
    });
    expect(asked[0]!.questions[0]).toMatchObject({ monitor: 'The monitor’s report.', web: 'A fresh web report.' });
    expect((await stored()).at(-1)).toMatchObject({
      version: 4,
      research: 'The monitor’s report. + A fresh web report.',
      sources: [{ key: 'n7' }],
    });
  });

  it('the monitor’s search never returns an item that entered the monitor after the limit', async () => {
    const item = async (title: string, enqueuedAt: string): Promise<Found> => {
      const [a] = await sql<{ id: number }[]>`
        INSERT INTO news_articles (external_id, origin, url, title, body, published_at, collected_at, text_status, lang)
        VALUES (${title}, 'rss:test', ${`https://example.org/${title}`}, ${title}, 'x', now(), now(), 'kept', 'en') RETURNING id::int`;
      const [q] = await sql<{ id: number }[]>`
        INSERT INTO analyzable_items (kind, news_article_id, state, summary, importance, enqueued_at)
        VALUES ('news_article', ${a!.id}, 'ready', 'a summary', 7, ${enqueuedAt}::timestamptz) RETURNING id::int`;
      return {
        key: `n${q!.id}`,
        kind: 'news_article',
        source: 'rss:test',
        title,
        summary: 'a summary',
        url: null,
        discussionUrl: null,
        publishedAt: enqueuedAt,
        lang: 'en',
        similarity: 0.8,
        copies: 1,
      };
    };
    const before = await item('before', '2026-12-18T09:00:00Z');
    const after = await item('after', '2026-12-18T11:00:00Z');
    const find = findUntil(new Date('2026-12-18T10:00:00Z'), async () => [before, after]);
    expect((await find('anything', 30, 8, () => {})).map((f) => f.title)).toEqual(['before']);
  });
});

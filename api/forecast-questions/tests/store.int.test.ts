// The forecasting questions from the database: what the job stored for a weekly, the pipeline's only, the kept ones first; the review;
// and a person's ratings.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { ForecastQuestionsResponse } from '../schemas';
import { dbForecastQuestions } from '../store';

// A general weekly ending on `weekEnd` (its content is not read here) and a run of the job for it.
async function run(weekEnd: string, status = 'done', backfilled = false): Promise<number> {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('weekly', now(), now(), 'done') RETURNING id::int`;
  const [w] = await sql<{ id: number }[]>`
    INSERT INTO weekly_digests (week_end, run_id, content) VALUES (${weekEnd}::date, ${r!.id}, '{}'::jsonb) RETURNING id::int`;
  const [f] = await sql<{ id: number }[]>`
    INSERT INTO forecast_runs (weekly_digest_id, status, backfilled, model) VALUES (${w!.id}, ${status}, ${backfilled}, 'm')
    RETURNING id::int`;
  return f!.id;
}
let n = 0;
async function question(runId: number, title: string, over: { origin?: string; kept?: boolean } = {}): Promise<void> {
  const verdict = { meaningful: 'good', unambiguous: 'great', resolvable: 'yes', probability: 30, reason: 'Clear.' };
  await sql`
    INSERT INTO forecast_questions (run_id, storyline_id, storyline_headline, origin, title, background, window_start, deadline,
      resolution, sources, used, problems, verdict, kept, text_hash)
    VALUES (${runId}, 'military.1', 'Border clashes widen', ${over.origin ?? 'pipeline'}, ${title}, 'Background.', '2026-12-18',
      '2027-01-20', 'Yes if signed.', ${JSON.stringify([{ name: 'Reuters', url: null }])}::jsonb,
      ${JSON.stringify([{ key: 'n12', what: 'rss:bbc · 2026-12-17 · Talks set' }])}::jsonb, '[]'::jsonb,
      ${JSON.stringify(verdict)}::jsonb, ${over.kept ?? true}, ${`hash${++n}`})`;
}

describe('dbForecastQuestions', () => {
  beforeEach(resetData);

  it('is empty, not an error, before any question is stored', async () => {
    expect(ForecastQuestionsResponse.parse(await dbForecastQuestions.week())).toEqual({
      weekEnd: '',
      weeks: [],
      backfilled: false,
      review: false,
      questions: [],
    });
  });

  it('gives a week’s questions, the kept ones first and never the baseline’s; the latest week by default', async () => {
    const old = await run('2026-12-04', 'done', true);
    await question(old, 'An older question?');
    const latest = await run('2026-12-11');
    await question(latest, 'A dropped question?', { kept: false });
    await question(latest, 'A kept question?');
    await question(latest, 'A baseline question?', { origin: 'baseline' });
    const failed = await run('2026-12-18', 'failed'); // a run that failed is not a week with questions
    await question(failed, 'A question of a failed run?');

    const r = ForecastQuestionsResponse.parse(await dbForecastQuestions.week());
    expect(r).toMatchObject({ weekEnd: '2026-12-11', weeks: ['2026-12-04', '2026-12-11'], backfilled: false });
    expect(r.questions.map((q) => [q.title, q.kept])).toEqual([
      ['A kept question?', true],
      ['A dropped question?', false],
    ]);
    expect(r.questions[0]).toMatchObject({
      storyline: 'Border clashes widen',
      windowStart: '2026-12-18',
      deadline: '2027-01-20',
      sources: [{ name: 'Reuters', url: null }],
      used: [{ key: 'n12', what: 'rss:bbc · 2026-12-17 · Talks set' }],
      duplicateOf: null,
      verdict: { probability: 30 },
      forecasts: [],
      outcome: null,
      myRating: null,
    });

    const older = ForecastQuestionsResponse.parse(await dbForecastQuestions.week('2026-12-04'));
    expect(older).toMatchObject({ weekEnd: '2026-12-04', backfilled: true });
    expect(older.questions.map((q) => q.title)).toEqual(['An older question?']);
    expect((await dbForecastQuestions.week('2026-11-27')).questions).toEqual([]);
  });

  it('gives a review every question of the week, the baseline’s too, with nothing of what the job concluded', async () => {
    const id = await run('2026-12-11');
    await question(id, 'A kept question?');
    await question(id, 'A dropped question?', { kept: false });
    await question(id, 'A baseline question?', { origin: 'baseline' });
    const r = ForecastQuestionsResponse.parse(await dbForecastQuestions.week(undefined, { review: true }));
    expect(r.review).toBe(true);
    expect(r.questions.map((q) => q.title).sort()).toEqual([
      'A baseline question?',
      'A dropped question?',
      'A kept question?',
    ]);
    expect(r.questions.map((q) => q.hash)).toEqual(r.questions.map((q) => q.hash).sort()); // by hash: an order that tells nothing
    for (const q of r.questions)
      expect(q).toMatchObject({ kept: null, duplicateOf: null, problems: [], verdict: null });
  });

  it('gives a question its forecasts, by version, with the rationale of the run nearest the median and what was read; none in a review', async () => {
    const id = await run('2026-12-11');
    await question(id, 'A kept question?');
    const [q] = (await dbForecastQuestions.week()).questions;
    const runs = [
      { probability: 10, rationale: 'Low.' },
      { probability: 23, rationale: 'Middle.' },
      { probability: 50, rationale: 'High.' },
    ];
    await sql`
      INSERT INTO question_forecasts (question_id, version, model, forecaster, probability, low, high, runs, research, sources, content_hash)
      VALUES (${q!.id}, 2, 'm', 'f', 23, 10, 50, ${JSON.stringify(runs)}::jsonb, 'The monitor’s report. [n7]',
        ${JSON.stringify([{ key: 'n7', what: 'rss:bbc · 2026-12-17 · Talks set' }])}::jsonb, 'h1')`;

    const r = ForecastQuestionsResponse.parse(await dbForecastQuestions.week());
    expect(r.questions[0]!.forecasts).toMatchObject([
      {
        version: 2,
        model: 'm',
        probability: 23,
        low: 10,
        high: 50,
        runs: [10, 23, 50],
        rationale: 'Middle.',
        research: 'The monitor’s report. [n7]',
        sources: [{ key: 'n7', what: 'rss:bbc · 2026-12-17 · Talks set' }],
      },
    ]);
    const review = ForecastQuestionsResponse.parse(await dbForecastQuestions.week(undefined, { review: true }));
    expect(review.questions[0]!.forecasts).toEqual([]);
  });

  it('gives a resolved question its outcome, with each reading and a failed reader as null; none in a review', async () => {
    const id = await run('2026-12-11');
    await question(id, 'A kept question?');
    const [q] = (await dbForecastQuestions.week()).questions;
    const reading = {
      outcome: 'no',
      explanation: 'Nothing was signed.',
      weaknesses: 'A signing may have gone unreported.',
      evidence: [{ url: 'https://example.org/a', quote: 'Talks ended without a text.', date: '2027-01-18' }],
      searches: ['ceasefire signed'],
    };
    await sql`
      INSERT INTO question_resolutions (question_id, outcome, agreed, readings, decision, reader_model, decider_model)
      VALUES (${q!.id}, 'no', false, ${JSON.stringify([reading, { ...reading, outcome: 'yes' }, { error: 'fetch failed' }])}::jsonb,
        ${JSON.stringify(reading)}::jsonb, 'm', 'd')`;

    const { searches: _, ...shown } = reading;
    const r = ForecastQuestionsResponse.parse(await dbForecastQuestions.week());
    expect(r.questions[0]!.outcome).toMatchObject({
      outcome: 'no',
      agreed: false,
      readings: [shown, { ...shown, outcome: 'yes' }, null],
      decision: shown,
    });
    const review = ForecastQuestionsResponse.parse(await dbForecastQuestions.week(undefined, { review: true }));
    expect(review.questions[0]!.outcome).toBeNull();
  });

  it('keeps one rating per person and question, the last one given, and shows each person their own', async () => {
    const id = await run('2026-12-11');
    await question(id, 'A kept question?');
    const [q] = (await dbForecastQuestions.week()).questions;
    const first = { interesting: 4, original: null, verifiable: null, clear: null, notes: '' };
    const second = { interesting: 2, original: 5, verifiable: 3, clear: 1, notes: 'vague threshold' };
    expect(await dbForecastQuestions.rate(q!.id, 'ana@x.test', first)).toBe(true);
    expect(await dbForecastQuestions.rate(q!.id, 'ana@x.test', second)).toBe(true);
    expect(await dbForecastQuestions.rate(q!.id, 'ben@x.test', first)).toBe(true);
    expect(await dbForecastQuestions.rate(999, 'ana@x.test', first)).toBe(false);

    const mine = async (rater?: string) =>
      (await dbForecastQuestions.week(undefined, { rater })).questions[0]!.myRating;
    expect(await mine('ana@x.test')).toEqual(second);
    expect(await mine('ben@x.test')).toEqual(first);
    expect(await mine('cal@x.test')).toBeNull();
    expect(await mine()).toBeNull();
    const rows = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM forecast_question_ratings`;
    expect(rows[0]!.n).toBe(2);
  });
});

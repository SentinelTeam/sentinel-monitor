// The forecasting questions over HTTP, with a fake store: reading a week, the review, and rating a question.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { Authenticate } from '../../auth/access';
import type { Role } from '../../auth/roles';
import { ForecastQuestionsResponse, type ForecastRating } from '../schemas';
import { noForecastQuestions, type ForecastQuestionsStore } from '../store';

const rating: ForecastRating = { interesting: 4, original: 2, verifiable: 5, clear: null, notes: 'ok' };

describe('/forecast-questions', () => {
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let base = '';
  let role: Role | null = 'analyst';
  const asked: unknown[] = [];
  const rated: unknown[] = [];

  const store: ForecastQuestionsStore = {
    // Empty forecast performance data for existing tests.
    scores: noForecastQuestions.scores,
    models: noForecastQuestions.models,

    week: async (weekEnd, opts) => {
      asked.push([weekEnd, opts]);
      return {
        weekEnd: weekEnd ?? '2026-12-11',
        weeks: ['2026-12-04', '2026-12-11'],
        backfilled: false,
        review: !!opts?.review,
        questions: [],
      };
    },
    rate: async (id, rater, r) => {
      rated.push([id, rater, r]);
      return id === 7;
    },
  };

  const authenticate: Authenticate = async () => (role ? { email: `${role}@x.test`, name: 'N', role } : null);
  const put = (path: string, body: unknown) =>
    fetch(base + path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  beforeAll(async () => {
    server = createApp({ authenticate, forecastQuestions: store }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('answers in the contract shape, for a week and for the latest, with the ratings of the person asking', async () => {
    role = 'analyst';
    asked.length = 0;
    const week = ForecastQuestionsResponse.parse(
      await (await fetch(`${base}/forecast-questions?week=2026-12-04`)).json(),
    );
    expect(week.weekEnd).toBe('2026-12-04');
    const latest = ForecastQuestionsResponse.parse(await (await fetch(`${base}/forecast-questions`)).json());
    expect(latest).toMatchObject({ weekEnd: '2026-12-11', review: false });
    expect(asked).toEqual([
      ['2026-12-04', { rater: 'analyst@x.test', review: false }],
      [undefined, { rater: 'analyst@x.test', review: false }],
    ]);
  });

  it('a stranger reads the questions, with nobody’s ratings', async () => {
    role = null;
    asked.length = 0;
    expect((await fetch(`${base}/forecast-questions`)).status).toBe(200);
    expect(asked).toEqual([[undefined, { rater: undefined, review: false }]]);
  });

  it('refuses a week that is not a day', async () => {
    expect((await fetch(`${base}/forecast-questions?week=last`)).status).toBe(400);
  });

  it('gives the review to an analyst, and to nobody below', async () => {
    role = 'analyst';
    const r = ForecastQuestionsResponse.parse(await (await fetch(`${base}/forecast-questions?review=1`)).json());
    expect(r.review).toBe(true);
    role = 'reader';
    expect((await fetch(`${base}/forecast-questions?review=1`)).status).toBe(403);
    role = null;
    expect((await fetch(`${base}/forecast-questions?review=1`)).status).toBe(403);
  });

  it('stores an analyst’s rating under their email', async () => {
    role = 'analyst';
    rated.length = 0;
    const res = await put('/forecast-questions/7/rating', rating);
    expect([res.status, await res.json()]).toEqual([200, rating]);
    expect(rated).toEqual([[7, 'analyst@x.test', rating]]);
  });

  it('refuses a rating that is not one, a question that does not exist, and a reader or a stranger', async () => {
    role = 'analyst';
    expect((await put('/forecast-questions/7/rating', { ...rating, interesting: 6 })).status).toBe(400);
    expect((await put('/forecast-questions/7/rating', { interesting: 3 })).status).toBe(400);
    expect((await put('/forecast-questions/x/rating', rating)).status).toBe(400);
    expect((await put('/forecast-questions/8/rating', rating)).status).toBe(404);
    role = 'reader';
    expect((await put('/forecast-questions/7/rating', rating)).status).toBe(403);
    role = null;
    expect((await put('/forecast-questions/7/rating', rating)).status).toBe(401);
  });

  it('is empty, in the contract shape, with no store', async () => {
    role = 'analyst';
    const bare = createApp({ authenticate }).listen(0, '127.0.0.1');
    await new Promise((resolve) => bare.once('listening', resolve));
    const res = await fetch(`http://127.0.0.1:${(bare.address() as AddressInfo).port}/forecast-questions`);
    expect(ForecastQuestionsResponse.parse(await res.json()).questions).toEqual([]);
    await new Promise((resolve) => bare.close(resolve));
  });
});

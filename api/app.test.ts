// The API over HTTP, on the mock source: every route answers, and answers in the contract's shape.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { everyone } from './auth/access';
import { Report, StoryDetail } from './contract';
import { mockSource } from './mock/source';

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';

beforeAll(async () => {
  server = createApp(mockSource, { authenticate: everyone }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

describe('reading API on mock data', () => {
  it.each(['/reports/daily', '/reports/weekly', '/reports/daily?tag=ai&weak=1', '/reports/weekly?tag=ai&weak=1'])(
    '%s',
    async (path) => {
      const { status, body } = await get(path);
      expect(status).toBe(200);
      const report = Report.parse(body);
      expect(report.date).toBe('2026-10-05'); // the mock's latest date
      expect(report.latest).toBe('2026-10-05');
      expect(report.sections.length).toBeGreaterThan(0);
    },
  );

  it('the France story page is the real story 60', async () => {
    const { status, body } = await get('/stories/60');
    expect(status).toBe(200);
    const story = StoryDetail.parse(body);
    expect(story.support).toMatchObject({ items: 21, evidence: 17, restatements: 4, newsSources: 4, socialSources: 1 });
    expect(story.support.concentration).toEqual({ source: 'r/worldnews', items: 15, totalItems: 21 });
  });

  it('every story in the daily report has a page', async () => {
    const report = Report.parse((await get('/reports/daily')).body);
    for (const s of report.sections.flatMap((x) => x.stories)) {
      expect((await get(`/stories/${s.id}`)).status).toBe(200);
    }
  });

  it('a date with no data gives an empty report, not an error', async () => {
    const report = Report.parse((await get('/reports/daily?date=2026-01-01')).body);
    expect(report.sections).toEqual([]);
  });

  it('rejects bad input', async () => {
    expect((await get('/reports/monthly')).status).toBe(400);
    expect((await get('/reports/daily?date=yesterday')).status).toBe(400);
    expect((await get('/stories/abc')).status).toBe(400);
    expect((await get('/stories/999999')).status).toBe(404);
  });
});

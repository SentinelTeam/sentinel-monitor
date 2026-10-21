import { readFileSync } from 'node:fs';
import AdmZip from 'adm-zip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../../../store/db';
import { resetData } from '../../../../test/db';
import { runBackfill } from '../backfill';

const sample = readFileSync(new URL('./sample.gkg.tsv', import.meta.url), 'utf8'); // 5 lines, 4 over the casualty cut
const zipOf = (text: string) => {
  const z = new AdmZip();
  z.addFile('f.gkg.csv', Buffer.from(text));
  return new Blob([new Uint8Array(z.toBuffer())]);
};

// Four files, 16:30 to 17:30: A and B hold the same four articles, C is not on the server, D always fails.
const BY_STAMP: Record<string, () => Response> = {
  '20261006163000': () => new Response(zipOf(sample), { status: 200 }),
  '20261006164500': () => new Response(zipOf(sample), { status: 200 }),
  '20261006170000': () => new Response('', { status: 404 }),
  '20261006171500': () => new Response('', { status: 500 }),
};
const range = { from: new Date('2026-10-06T16:30:00Z'), to: new Date('2026-10-06T17:30:00Z') };
const options = { ...range, concurrency: 2, retryWaitMs: 0 };

describe('GDELT backfill', () => {
  beforeEach(async () => {
    await resetData();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => BY_STAMP[/(\d{14})\.gkg/.exec(input)![1]!]!()),
    );
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stores the articles over the casualty cut once, and says what was missing and what failed', async () => {
    const r = await runBackfill(options);
    expect(r).toMatchObject({ files: 4, downloaded: 2, articles: 8, inserted: 4 });
    expect(r.missing).toEqual(['20261006170000']);
    expect(r.failed).toEqual(['20261006171500']);
    const rows = await sql`SELECT origin, body, text_status, feed_tags FROM news_articles`;
    expect(rows).toHaveLength(4); // the same four in two files are four rows
    expect(rows[0]).toMatchObject({ origin: 'gdelt', text_status: 'pending', feed_tags: ['gdelt', 'casualties'] });
    expect(rows[0]!.body).toMatch(/^GDELT GKG counts: \d+ killed, \d+ wounded$/);
  });

  it('is safe to run again: nothing new is inserted', async () => {
    await runBackfill(options);
    const again = await runBackfill(options);
    expect(again.inserted).toBe(0);
    expect(Number((await sql`SELECT count(*) AS n FROM news_articles`)[0]!.n)).toBe(4);
  });

  it("keeps GDELT's own publication time and stamps the collection time as now", async () => {
    await runBackfill(options);
    const [row] =
      await sql`SELECT published_at::text AS p, collected_at > now() - interval '1 minute' AS fresh FROM news_articles ORDER BY published_at LIMIT 1`;
    expect(row!.p).toContain('2026-10-06');
    expect(row!.fresh).toBe(true);
  });

  it('retries a file that failed before giving up (the retries are counted, not hidden)', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (/20261006163000/.test(input)) calls++;
        return calls <= 2 ? new Response('', { status: 503 }) : BY_STAMP['20261006163000']!();
      }),
    );
    const r = await runBackfill({
      from: new Date('2026-10-06T16:30:00Z'),
      to: new Date('2026-10-06T16:45:00Z'),
      concurrency: 1,
      retries: 2,
      retryWaitMs: 0,
    });
    expect(r.failed).toEqual([]); // the first attempt (2 addresses) failed, the second worked
    expect(r.downloaded).toBe(1);
  });
});

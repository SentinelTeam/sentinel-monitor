// The attach stage's database writes, with the LLM faked (test/fake-llm.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, resetFake } from '../../../test/fake-llm';
import { resetData } from '../../../test/db';
import { client as sql } from '../../../store/db';
import type { Item } from '../../items';
import { attach } from '../attach';
import type { Label } from '../../lib/triage';

vi.mock('../../lib/openrouter', () => import('../../../test/fake-llm'));

describe('attach', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('desks writing to the same stories in opposite order do not deadlock', async () => {
    const [run] =
      await sql`INSERT INTO runs (pipeline, window_start, window_end) VALUES ('test', now(), now()) RETURNING id::int`;
    const runId = run!.id as number;
    const story = async (title: string) => {
      const [s] =
        await sql`INSERT INTO stories (title, first_seen, last_seen, created_run_id) VALUES (${title}, now(), now(), ${runId}) RETURNING id::int`;
      for (const scope of ['military', 'cyber'])
        await sql`INSERT INTO story_scopes (story_id, scope, relevance, run_id) VALUES (${s!.id}, ${scope}, 5, ${runId})`;
      return `S${s!.id}`;
    };
    const s1 = await story('One');
    const s2 = await story('Two');

    // 200 items in two desks; the military desk fills S1 then S2, the cyber desk S2 then S1,
    // so their transactions lock the same two story rows in opposite order.
    const items: Item[] = [];
    const labels = new Map<string, Label>();
    for (let i = 1; i <= 200; i++) {
      const [n] =
        await sql`INSERT INTO news_articles (external_id, origin, title, published_at) VALUES (${'a' + i}, 'rss:test', ${'Item ' + i}, now()) RETURNING id::int`;
      const desk = i % 2 ? 'military' : 'cyber';
      items.push({
        key: `n${n!.id}`,
        kind: 'news_article',
        id: n!.id,
        source: 'rss:test',
        title: `Item ${i}`,
        text: '',
        author: null,
        lang: null,
        publishedAt: new Date(),
        collectedAt: new Date(),
      });
      labels.set(`n${n!.id}`, { relevant: true, score: 8, scopes: [desk], reason: 'test' });
    }
    fake.assign = (desk, _cards, _key, index) => {
      const firstHalf = index < 12;
      return desk === 'military' ? (firstHalf ? s1 : s2) : firstHalf ? s2 : s1;
    };

    await expect(attach(items, labels, runId, 999)).resolves.toBeDefined();
    expect(Number((await sql`SELECT count(*) AS n FROM story_items`)[0]!.n)).toBe(200);
  });
});

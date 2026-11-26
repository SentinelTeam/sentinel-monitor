// An event lookup from the API's side (create) to the worker's (lookupsOnce), on a real database, the fake model and a fake embedder that
// turns the words of a text into a vector (so texts that share words are close).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbLookups } from '../../api/lookups/store';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { calls, fake, last, resetFake } from '../../test/fake-llm';
import { NOVELTY } from '../config';
import { findItems, readItemText, type SearchDetail } from '../lib/find-items';
import { LlmError } from '../lib/llm-error';
import { lookupsOnce } from '../steps/lookup';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const vec = (text: string, dims: number): number[] => {
  const v = new Array<number>(dims).fill(0);
  for (const w of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    let x = 2166136261; // FNV-1a, so that different words rarely share a place
    for (const c of w) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0;
    v[x % dims] = (v[x % dims] ?? 0) + 1;
  }
  const norm = Math.sqrt(v.reduce((s, y) => s + y * y, 0)) || 1;
  return v.map((y) => y / norm);
};
vi.mock('../lib/embed', () => ({
  embedTexts: async (
    texts: string[],
    opts: { dimensions: number; onUsage?: (u: { costUsd: number; inputTokens: number; outputTokens: number }) => void },
  ) => {
    await opts.onUsage?.({ costUsd: 0.00001, inputTokens: 10, outputTokens: 0 });
    return texts.map((t) => vec(t, opts.dimensions));
  },
}));

// A kept news article with its summary and its vector. `daysAgo` is when it was published.
async function kept(title: string, summary: string, daysAgo = 0, origin = 'rss:test'): Promise<number> {
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, url, title, body, published_at, collected_at, text_status, lang)
    VALUES (${`k${Math.random()}`}, ${origin}, ${`https://example.org/${Math.random()}`}, ${title}, 'x',
            now() - make_interval(days => ${daysAgo}), now(), 'kept', 'en') RETURNING id::int`;
  const [q] = await sql<{ id: number }[]>`
    INSERT INTO analyzable_items (kind, news_article_id, state, summary, importance)
    VALUES ('news_article', ${a!.id}, 'ready', ${summary}, 7) RETURNING id::int`;
  await sql`
    INSERT INTO item_embeddings (item_id, model, embedding, english, pool, published_at)
    VALUES (${q!.id}, ${NOVELTY.model}, ${JSON.stringify(vec(`${title} ${summary}`, NOVELTY.dimensions))}, true, 'kept',
            now() - make_interval(days => ${daysAgo}))`;
  return q!.id;
}

const row = async (id: number) =>
  (
    await sql`SELECT status, found, attempts, error, lease_owner, cost_usd::float AS cost, result FROM lookups WHERE id = ${id}`
  )[0]!;

beforeEach(async () => {
  await resetData();
  resetFake();
});

describe('a lookup', () => {
  beforeEach(async () => {
    await kept('Ebola outbreak passes 11000 cases', 'Congo says Ebola cases passed 11000 this week', 0, 'rss:rt');
    await kept('Ebola outbreak passes 11000 cases', 'The Ebola count in Congo reached 11000', 0, 'gdelt'); // a syndicated copy
    await kept('Bank reports quarterly earnings', 'A large bank beat profit forecasts this quarter');
    await kept('Ebola outbreak begins in Congo', 'First Ebola cases are reported in Congo', 10); // too old for 3 days
  });

  it('finds the items about the event, collapses the copy, leaves out the unrelated and the too old, and cites what the model cites', async () => {
    const { id } = await dbLookups.create('Ebola in Congo passed 11000 cases, what do we have?', 3);
    expect(await lookupsOnce('w1')).toBe(1);

    const r = await row(id);
    expect(r.status).toBe('done');
    expect(r.found).toBe(1);
    expect(r.lease_owner).toBeNull();
    expect(r.cost).toBeGreaterThan(0);
    const items = r.result.items as {
      key: string;
      title: string;
      copies: number;
      cited: boolean;
      source: string;
      url: string;
    }[];
    expect(items.map((i) => i.title)).toEqual(['Ebola outbreak passes 11000 cases']);
    expect(items[0]).toMatchObject({ copies: 2, cited: true });
    expect(items[0]!.url).toMatch(/^https:\/\/example\.org\//);
    // the model's made-up key is taken out of the text, its real one kept
    expect(r.result.summary).toBe(`## What we have\nThe items say something [${items[0]!.key}].`);
    expect(last.user).toContain('(1 more items carried this same headline)');
    expect(calls.lookup).toBe(1);
    // the description reached the prompt, and nothing is left for another worker
    expect(last.system).toContain('Ebola in Congo passed 11000 cases');
    expect(await lookupsOnce('w1')).toBe(0);
  });

  it('answers that nothing is about it, without asking a model, when the search finds nothing', async () => {
    const { id } = await dbLookups.create('Zebra migration across the savanna', 3);
    await lookupsOnce('w1');
    const r = await row(id);
    expect(r.status).toBe('done');
    expect(r.result).toEqual({ summary: '## What we have\nNothing we have collected is about this event.', items: [] });
    expect(calls.lookup).toBeUndefined();
  });

  it('a provider outage counts nothing against the lookup and gives it back; the next try finishes it', async () => {
    const { id } = await dbLookups.create('Ebola in Congo passed 11000 cases', 3);
    fake.failures = [new LlmError('provider down', 'provider')];
    await expect(lookupsOnce('w1')).rejects.toThrow('provider down');
    expect(await row(id)).toMatchObject({ status: 'working', attempts: 0, lease_owner: null });
    await lookupsOnce('w2');
    expect((await row(id)).status).toBe('done');
  });

  it('fails after three bad answers in a row', async () => {
    const { id } = await dbLookups.create('Ebola in Congo passed 11000 cases', 3);
    fake.failures = [1, 2, 3].map((i) => new LlmError(`bad ${i}`, 'answer'));
    for (let i = 0; i < 3; i++) await lookupsOnce('w1');
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 3, error: 'bad 3' });
    expect(await lookupsOnce('w1')).toBe(0);
  });

  it('is not taken twice, and a cancelled one is left alone', async () => {
    const a = await dbLookups.create('Ebola in Congo passed 11000 cases', 3);
    const b = await dbLookups.create('Ebola in Congo passed 11000 cases again', 3);
    expect(await dbLookups.cancel(a.id)).toBe('cancelled');
    expect(await lookupsOnce('w1')).toBe(1);
    expect((await row(a.id)).status).toBe('cancelled');
    expect((await row(b.id)).status).toBe('done');
    expect(await dbLookups.cancel(b.id)).toBe('finished');
    expect(await dbLookups.cancel(999)).toBe('unknown');
    const got = await dbLookups.get(b.id);
    expect(got?.result?.items).toHaveLength(1);
    expect((await dbLookups.list(10)).map((l) => l.id)).toEqual([b.id, a.id]);
  });
});

describe('findItems, told what each stage did', () => {
  it('reports the words, the candidates of each search, the bar, the collapsed copies, and how each returned item was found', async () => {
    await kept('Ebola outbreak passes 11000 cases', 'Congo says Ebola cases passed 11000 this week', 0, 'rss:rt');
    await kept('Ebola outbreak passes 11000 cases', 'The Ebola count in Congo reached 11000', 0, 'gdelt'); // a syndicated copy
    await kept('Bank reports quarterly earnings', 'A large bank beat profit forecasts this quarter');
    let detail: SearchDetail | undefined;
    const found = await findItems(
      'Ebola in Congo passed 11000 cases',
      3,
      10,
      () => {},
      (d) => void (detail = d),
    );

    expect(found).toHaveLength(1);
    expect(detail).toBeDefined();
    const d = detail!;
    expect(d.terms).toEqual(expect.arrayContaining(['ebola', 'congo']));
    expect(d.vector.candidates).toBe(3); // every kept item of the window is a candidate by meaning
    expect(d.vector.best).toBeGreaterThan(d.vector.worst!); // best first
    expect(d.words.candidates).toBe(2); // the two Ebola items share words with the description; the bank does not
    expect(d.merge.bar).toBeGreaterThanOrEqual(0.35); // never under LOOKUP.minSimilarity
    expect(d.merge.kept).toBe(2); // the bank item did not reach the bar
    expect(d.collapse).toEqual({ before: 2, after: 1 }); // the syndicated copy
    expect(d.returned).toBe(1);
    expect(d.items[0]).toMatchObject({ via: 'both', copies: 2 }); // found by meaning and by words, with its copy counted
    expect(d.embedMs).toBeGreaterThanOrEqual(0);
  });

  it('works the same without a listener, and says nothing was found for words that match nothing', async () => {
    await kept('Bank reports quarterly earnings', 'A large bank beat profit forecasts this quarter');
    expect(await findItems('Ebola in Congo', 3, 10, () => {})).toEqual([]);
    let detail: SearchDetail | undefined;
    await findItems(
      'Ebola in Congo',
      3,
      10,
      () => {},
      (d) => void (detail = d),
    );
    expect(detail!.words.candidates).toBe(0);
    expect(detail!.returned).toBe(0);
    expect(detail!.items).toEqual([]);
  });

  it('finds an item by the words typed without accents, and the other way round (migration 0028)', async () => {
    await kept(
      'Santiago Peña visits Asunción',
      'The Paraguayan president met bankers in Asunción about the Ueno collapse',
    );
    await kept('Bank reports quarterly earnings', 'A large bank beat profit forecasts this quarter');
    for (const typed of ['pena asuncion', 'Peña Asunción', 'PEÑA asuncion']) {
      const found = await findItems(typed, 3, 10, () => {}, undefined, 'words');
      expect(found.map((i) => i.title)).toEqual(['Santiago Peña visits Asunción']);
    }
  });
});

describe('readItemText', () => {
  it('gives the text and the text status of a news item, by its key', async () => {
    const id = await kept('Title', 'Summary');
    await sql`UPDATE news_articles SET body = 'The fetched page text.', text_status = 'fetched'
              WHERE id = (SELECT news_article_id FROM analyzable_items WHERE id = ${id})`;
    expect(await readItemText(`n${id}`)).toEqual({ body: 'The fetched page text.', textStatus: 'fetched' });
  });

  it('a post has its text and no text status', async () => {
    const [sub] = await sql<
      { id: number }[]
    >`INSERT INTO reddit_subreddits (name, tier, scopes, status, discovered_via) VALUES ('osint', 1, '{}', 'active', 'test') RETURNING id::int`;
    const [post] = await sql<{ id: number }[]>`
      INSERT INTO reddit_posts (external_id, subreddit_id, title, body, permalink, content_hash, published_at)
      VALUES ('p1', ${sub!.id}, 'A post', 'What the author wrote.', '/r/osint/p1', 'h1', now()) RETURNING id::int`;
    const [item] = await sql<{ id: number }[]>`
      INSERT INTO analyzable_items (kind, reddit_post_id, state, summary, importance)
      VALUES ('reddit_post', ${post!.id}, 'ready', 'S', 7) RETURNING id::int`;
    expect(await readItemText(`p${item!.id}`)).toEqual({ body: 'What the author wrote.', textStatus: null });
  });

  it('a key that names nothing, or is not a key, gives null', async () => {
    expect(await readItemText('n999999')).toBeNull();
    expect(await readItemText('d4')).toBeNull();
    expect(await readItemText("n1'; select 1")).toBeNull();
  });
});

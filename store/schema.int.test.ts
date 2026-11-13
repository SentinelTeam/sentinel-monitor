// The database rules the rest of the code relies on.
import { beforeEach, describe, expect, it } from 'vitest';
import { resetData } from '../test/db';
import { client as sql } from './db';

async function seedStoryAndItems() {
  const [run] =
    await sql`INSERT INTO runs (pipeline, window_start, window_end) VALUES ('test', now(), now()) RETURNING id`;
  const [sub] =
    await sql`INSERT INTO reddit_subreddits (name, discovered_via) VALUES ('worldnews', 'test') RETURNING id`;
  const [post] =
    await sql`INSERT INTO reddit_posts (external_id, subreddit_id, title, permalink, content_hash, published_at)
                           VALUES ('abc', ${sub!.id}, 'Post', 'https://reddit.com/x', 'h', now()) RETURNING id`;
  const [news] = await sql`INSERT INTO news_articles (external_id, origin, title, published_at)
                           VALUES ('n1', 'rss:rt', 'Article', now()) RETURNING id`;
  const [story] = await sql`INSERT INTO stories (title, first_seen, last_seen, created_run_id)
                            VALUES ('Story', now(), now(), ${run!.id}) RETURNING id`;
  return { runId: run!.id, postId: post!.id, newsId: news!.id, storyId: story!.id };
}

describe('schema rules', () => {
  beforeEach(resetData);

  it('story_items must point at exactly one item (exclusive arc)', async () => {
    const s = await seedStoryAndItems();
    await expect(
      sql`INSERT INTO story_items (story_id, run_id, kind) VALUES (${s.storyId}, ${s.runId}, 'evidence')`,
    ).rejects.toThrow(/story_items_exactly_one_item/);
    await expect(
      sql`INSERT INTO story_items (story_id, run_id, reddit_post_id, news_article_id, kind)
          VALUES (${s.storyId}, ${s.runId}, ${s.postId}, ${s.newsId}, 'evidence')`,
    ).rejects.toThrow(/story_items_exactly_one_item/);
    await sql`INSERT INTO story_items (story_id, run_id, reddit_post_id, kind) VALUES (${s.storyId}, ${s.runId}, ${s.postId}, 'evidence')`;
  });

  it('the same item cannot be attached to the same story twice', async () => {
    const s = await seedStoryAndItems();
    const attach = () =>
      sql`INSERT INTO story_items (story_id, run_id, news_article_id, kind) VALUES (${s.storyId}, ${s.runId}, ${s.newsId}, 'evidence')`;
    await attach();
    await expect(attach()).rejects.toThrow(/story_items_news_article_story_key/);
  });

  it('item_labels: exactly one item, score between 1 and 10', async () => {
    const s = await seedStoryAndItems();
    const label = (score: number) =>
      sql`INSERT INTO item_labels (run_id, news_article_id, relevant, score, reason, model)
          VALUES (${s.runId}, ${s.newsId}, true, ${score}, 'r', 'm')`;
    await expect(label(11)).rejects.toThrow(/item_labels_score_range/);
    await label(7);
  });

  it('subreddit names and Twitter usernames are unique (usernames case-insensitively)', async () => {
    await sql`INSERT INTO reddit_subreddits (name, discovered_via) VALUES ('iran', 'test')`;
    await expect(sql`INSERT INTO reddit_subreddits (name, discovered_via) VALUES ('iran', 'test')`).rejects.toThrow(
      /name_key/,
    );
    await sql`INSERT INTO twitter_accounts (username, added_via, interval_seconds, next_poll_at) VALUES ('WhiteHouse', 'test', 600, now())`;
    await expect(
      sql`INSERT INTO twitter_accounts (username, added_via, interval_seconds, next_poll_at) VALUES ('whitehouse', 'test', 600, now())`,
    ).rejects.toThrow(/username_key/);
  });

  it('chan_threads: a thread is one row per board, only the known statuses, and it needs no posts', async () => {
    await sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('g', 110062725, 'fetched')`;
    await expect(
      sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('g', 110062725, 'gone')`,
    ).rejects.toThrow(/chan_threads_board_thread_no_pk/);
    await sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('biz', 110062725, 'baseline')`; // the same number on another board
    await expect(sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('g', 1, 'failed')`).rejects.toThrow(
      /chan_threads_status/,
    );
    const [row] = await sql`SELECT count(*)::int AS n, bool_and(seen_at IS NOT NULL) AS dated FROM chan_threads`;
    expect(row).toEqual({ n: 2, dated: true });
    expect(await sql`SELECT 1 FROM chan_posts`).toHaveLength(0); // the rows above point at no post: there is no foreign key
  });

  it('analyzable_items: a 4chan post is an item, exactly one arc is set, and a post is queued once', async () => {
    const [post] = await sql`INSERT INTO chan_posts (external_id, published_at, board, thread_no, post_no, is_op, body)
                             VALUES ('g/100', now(), 'g', 100, 100, true, 'An opening post') RETURNING id`;
    const [news] =
      await sql`INSERT INTO news_articles (external_id, origin, title, published_at) VALUES ('n1', 'rss:test', 'Article', now()) RETURNING id`;
    await sql`INSERT INTO analyzable_items (kind, chan_post_id) VALUES ('chan_post', ${post!.id})`;
    await expect(
      sql`INSERT INTO analyzable_items (kind, chan_post_id) VALUES ('chan_post', ${post!.id})`,
    ).rejects.toThrow(/analyzable_items_chan_post_key/);
    await expect(
      sql`INSERT INTO analyzable_items (kind, chan_post_id, news_article_id) VALUES ('chan_post', ${post!.id + 1000}, ${news!.id})`,
    ).rejects.toThrow(/analyzable_items_exactly_one_item/);
    await expect(sql`INSERT INTO analyzable_items (kind) VALUES ('chan_post')`).rejects.toThrow(
      /analyzable_items_exactly_one_item/,
    );
    await expect(sql`INSERT INTO analyzable_items (kind, chan_post_id) VALUES ('chan_post', 999999)`).rejects.toThrow(
      /chan_post_id_chan_posts_id_fk/,
    ); // the foreign key is enforced too
  });
});

describe('migration 0008 (chan_post in analyzable_items)', () => {
  beforeEach(resetData);

  it('applies to a queue that already has rows, keeps them, and enforces the new rules for new rows only', async () => {
    // Put the table back as it was before 0008, with rows in it, then run the migration's SQL: what the real queue goes through.
    await sql`ALTER TABLE analyzable_items DROP CONSTRAINT analyzable_items_exactly_one_item`;
    await sql`DROP INDEX analyzable_items_chan_post_key`;
    await sql`ALTER TABLE analyzable_items DROP COLUMN chan_post_id`;
    await sql`ALTER TABLE analyzable_items ADD CONSTRAINT analyzable_items_exactly_one_item CHECK (num_nonnulls(news_article_id, reddit_post_id, reddit_comment_id, tweet_id) = 1)`;
    const [news] =
      await sql`INSERT INTO news_articles (external_id, origin, title, published_at) VALUES ('n1', 'rss:test', 'Article', now()) RETURNING id`;
    await sql`INSERT INTO analyzable_items (kind, news_article_id, state) VALUES ('news_article', ${news!.id}, 'rejected_1')`;

    const { readFileSync } = await import('node:fs');
    const migration = readFileSync(
      new URL('../store/migrations/0008_analysis_chan_posts.sql', import.meta.url),
      'utf8',
    );
    for (const statement of migration.split('--> statement-breakpoint')) await sql.unsafe(statement);

    expect(await sql`SELECT kind, state FROM analyzable_items`).toMatchObject([
      { kind: 'news_article', state: 'rejected_1' },
    ]);
    // Added without reading the old rows: NOT VALID, but enforced from now on.
    const rules =
      await sql`SELECT conname, convalidated FROM pg_constraint WHERE conrelid = 'analyzable_items'::regclass AND conname IN ('analyzable_items_exactly_one_item', 'analyzable_items_chan_post_id_chan_posts_id_fk') ORDER BY conname`;
    expect(rules.map((r) => [r.conname, r.convalidated])).toEqual([
      ['analyzable_items_chan_post_id_chan_posts_id_fk', false],
      ['analyzable_items_exactly_one_item', false],
    ]);
    await expect(sql`INSERT INTO analyzable_items (kind) VALUES ('chan_post')`).rejects.toThrow(
      /analyzable_items_exactly_one_item/,
    );
    const [post] =
      await sql`INSERT INTO chan_posts (external_id, published_at, board, thread_no, post_no, is_op) VALUES ('g/1', now(), 'g', 1, 1, true) RETURNING id`;
    await sql`INSERT INTO analyzable_items (kind, chan_post_id) VALUES ('chan_post', ${post!.id})`;
    // The optional validation the migration's header mentions works on what is there.
    await sql`ALTER TABLE analyzable_items VALIDATE CONSTRAINT analyzable_items_exactly_one_item`;
    await sql`ALTER TABLE analyzable_items VALIDATE CONSTRAINT analyzable_items_chan_post_id_chan_posts_id_fk`;
  });
});

describe('migration 0018 (filter_scores)', () => {
  beforeEach(resetData);

  it('one score per item and model, a new model keeps the old one, and the scores go with the item', async () => {
    const [sub] =
      await sql`INSERT INTO reddit_subreddits (name, discovered_via) VALUES ('worldnews', 'test') RETURNING id`;
    const [post] =
      await sql`INSERT INTO reddit_posts (external_id, subreddit_id, title, permalink, content_hash, published_at)
                VALUES ('p1', ${sub!.id}, 'Post', 'https://reddit.com/x', 'h', now()) RETURNING id`;
    const [comment] =
      await sql`INSERT INTO reddit_comments (external_id, post_id, parent_external_id, body, content_hash, published_at) VALUES ('c1', ${post!.id}, 'p1', 'text', 'h', now()) RETURNING id`;
    const [item] =
      await sql`INSERT INTO analyzable_items (kind, reddit_comment_id) VALUES ('reddit_comment', ${comment!.id}) RETURNING id`;
    await sql`INSERT INTO filter_scores (item_id, model, score) VALUES (${item!.id}, 'sentinel_v2', 0.012)`;
    await sql`INSERT INTO filter_scores (item_id, model, score) VALUES (${item!.id}, 'sentinel_v3', 0.4)`;
    await expect(
      sql`INSERT INTO filter_scores (item_id, model, score) VALUES (${item!.id}, 'sentinel_v2', 0.5)`,
    ).rejects.toThrow(/filter_scores_item_id_model_pk/);
    await expect(
      sql`INSERT INTO filter_scores (item_id, model, score) VALUES (999999, 'sentinel_v2', 0.5)`,
    ).rejects.toThrow(/filter_scores_item_id_analyzable_items_id_fk/);
    await sql`DELETE FROM analyzable_items WHERE id = ${item!.id}`;
    const [{ n }] = (await sql`SELECT count(*)::int AS n FROM filter_scores`) as unknown as [{ n: number }];
    expect(n).toBe(0);
  });
});

describe('migration 0021 (research_runs)', () => {
  beforeEach(resetData);

  it('a new run is queued, empty and unspent; the state is checked; steps are appended in order', async () => {
    const [run] = await sql<{ id: number; status: string; steps: unknown[]; cost: string; partial: boolean }[]>`
      INSERT INTO research_runs (question, days, cap_usd) VALUES ('what happened?', 7, 0.25)
      RETURNING id::int, status, steps, cost_usd::text AS cost, partial`;
    expect(run).toMatchObject({ status: 'queued', steps: [], cost: '0.000000', partial: false });

    await expect(sql`UPDATE research_runs SET status = 'paused' WHERE id = ${run!.id}`).rejects.toThrow(
      /research_runs_state/,
    );

    // the worker appends one event at a time; the trace keeps their order
    for (const step of [{ kind: 'plan' }, { kind: 'search' }, { kind: 'report' }])
      await sql`UPDATE research_runs SET steps = steps || ${JSON.stringify([step])}::jsonb WHERE id = ${run!.id}`;
    const [after] = await sql<{ steps: { kind: string }[] }[]>`SELECT steps FROM research_runs WHERE id = ${run!.id}`;
    expect(after!.steps.map((s) => s.kind)).toEqual(['plan', 'search', 'report']);
  });
});

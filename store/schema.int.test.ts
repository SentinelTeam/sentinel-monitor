// The database rules the rest of the code relies on.
import { beforeEach, describe, expect, it } from 'vitest';
import { resetData } from '../test/db';
import { client as sql } from './db';

async function seedStoryAndItems() {
  const [run] = await sql`INSERT INTO runs (pipeline, window_start, window_end) VALUES ('test', now(), now()) RETURNING id`;
  const [sub] = await sql`INSERT INTO reddit_subreddits (name, discovered_via) VALUES ('worldnews', 'test') RETURNING id`;
  const [post] = await sql`INSERT INTO reddit_posts (external_id, subreddit_id, title, permalink, content_hash, published_at)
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
    await expect(sql`INSERT INTO story_items (story_id, run_id, kind) VALUES (${s.storyId}, ${s.runId}, 'evidence')`).rejects.toThrow(
      /story_items_exactly_one_item/,
    );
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
    await expect(sql`INSERT INTO reddit_subreddits (name, discovered_via) VALUES ('iran', 'test')`).rejects.toThrow(/name_key/);
    await sql`INSERT INTO twitter_accounts (username, added_via, interval_seconds, next_poll_at) VALUES ('WhiteHouse', 'test', 600, now())`;
    await expect(
      sql`INSERT INTO twitter_accounts (username, added_via, interval_seconds, next_poll_at) VALUES ('whitehouse', 'test', 600, now())`,
    ).rejects.toThrow(/username_key/);
  });

  it('chan_threads: a thread is one row per board, only the known statuses, and it needs no posts', async () => {
    await sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('g', 110062725, 'fetched')`;
    await expect(sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('g', 110062725, 'gone')`).rejects.toThrow(/chan_threads_board_thread_no_pk/);
    await sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('biz', 110062725, 'baseline')`; // the same number on another board
    await expect(sql`INSERT INTO chan_threads (board, thread_no, status) VALUES ('g', 1, 'failed')`).rejects.toThrow(/chan_threads_status/);
    const [row] = await sql`SELECT count(*)::int AS n, bool_and(seen_at IS NOT NULL) AS dated FROM chan_threads`;
    expect(row).toEqual({ n: 2, dated: true });
    expect(await sql`SELECT 1 FROM chan_posts`).toHaveLength(0); // the rows above point at no post: there is no foreign key
  });
});

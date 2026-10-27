import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { claimJob, secondsUntilNextJob } from '../scheduler';

const addSub = (name: string, status: string, tier: number) =>
  sql`INSERT INTO reddit_subreddits (name, discovered_via, status, tier, posts_interval_seconds, next_posts_at, comments_interval_seconds, next_comments_at)
      VALUES (${name}, 'test', ${status}::reddit_subreddit_status, ${tier}, 86400, now() - interval '1 minute', 600, now() - interval '1 minute')`;

describe('a sampled subreddit', () => {
  beforeEach(resetData);

  it('is polled for posts, never for comments, and a candidate is not polled at all', async () => {
    await addSub('sampled_one', 'sampled', 3);
    await addSub('candidate_one', 'candidate', 3);

    const first = await claimJob();
    expect(first).toMatchObject({ name: 'sampled_one', kind: 'posts' });
    expect(await claimJob()).toBeNull(); // its comments are not due work, and the candidate is not work at all
  });

  it('comes after an active subreddit of a lower tier, and counts when the next job is due', async () => {
    await addSub('sampled_one', 'sampled', 3);
    await addSub('active_one', 'active', 1);
    expect(await claimJob()).toMatchObject({ name: 'active_one', kind: 'posts' });
    expect(await claimJob()).toMatchObject({ name: 'active_one', kind: 'comments' });
    expect(await claimJob()).toMatchObject({ name: 'sampled_one', kind: 'posts' });

    await sql`UPDATE reddit_subreddits SET next_posts_at = now() + interval '2 hours', posts_claimed_until = NULL`;
    await sql`UPDATE reddit_subreddits SET next_comments_at = now() + interval '9 hours', comments_claimed_until = NULL`;
    const wait = await secondsUntilNextJob();
    expect(wait).toBeGreaterThan(3600);
    expect(wait).toBeLessThan(3 * 3600);
  });
});

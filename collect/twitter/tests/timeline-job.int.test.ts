import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import type { TwitterClient } from '../client';
import { pollTimeline } from '../jobs/timeline';
import type { Claimed } from '../scheduler';
import type { ApiTweet, Timeline } from '../timeline';

const NOW = new Date('2026-10-10T04:00:00Z');
const ownId = '1879644163769335808';
// As the API answers since about 2026-10-09 10:00 UTC: every author has a rest_id and no name.
const nameless = (rest_id: string) => ({ rest_id, screen_name: null as unknown as string });
const entry = (id: string, over: Partial<ApiTweet> = {}): ApiTweet => ({
  tweet_id: id,
  created_at: 'Sat Oct 10 03:30:00 +0000 2026',
  text: `Tweet ${id}, with enough words in it`,
  lang: 'en',
  author: nameless(ownId),
  ...over,
});

const apiReturning = (page: Timeline) => ({ timeline: async () => page }) as unknown as TwitterClient;

async function account(): Promise<Claimed> {
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO twitter_accounts (username, added_via, interval_seconds, next_poll_at) VALUES ('WhiteHouse', 'test', 1800, now()) RETURNING id::int`;
  return {
    id: a!.id,
    username: 'WhiteHouse',
    tier: 0,
    intervalSeconds: 1800,
    newestTweetId: null,
    consecutiveErrors: 0,
  };
}

describe('a timeline poll when the API sends no screen names', () => {
  beforeEach(resetData);

  it("stores the account's own tweets and retweets, with the right authors", async () => {
    const original = entry('2108712224298811580', {
      text: 'Welcome to the team, looking forward to working with you',
      author: nameless('1542228578'),
    });
    const page: Timeline = {
      status: 'ok',
      user: { rest_id: ownId, profile: 'WhiteHouse', status: 'active' },
      timeline: [
        entry('2108733800637489365', {
          text: 'RT @JDVance: Welcome to the team, looking forward to wo…',
          retweeted_tweet: original,
        }),
        entry('2108733800637489000'),
        entry('2108733800637488000', { author: nameless('999') }), // a stranger's reply in the thread: cannot be attributed, skipped
      ],
    };
    const out = await pollTimeline(apiReturning(page), await account(), NOW);
    expect(out.newItems).toBe(2);
    expect(out).toMatchObject({ entries: 3, skipped: 1 });
    expect(out.detail).toContain('1/3 skipped (author unknown)'); // what is dropped is said, not silent
    const rows = await sql`SELECT external_id, author, is_retweet, url FROM tweets ORDER BY external_id DESC`;
    expect(rows).toEqual([
      {
        external_id: '2108733800637489365',
        author: 'JDVance',
        is_retweet: true,
        url: 'https://x.com/JDVance/status/2108712224298811580',
      },
      {
        external_id: '2108733800637489000',
        author: 'WhiteHouse',
        is_retweet: false,
        url: 'https://x.com/WhiteHouse/status/2108733800637489000',
      },
    ]);
  });
});

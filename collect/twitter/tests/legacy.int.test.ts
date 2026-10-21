import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { runLegacyImport, type LegacySource, type LegacyTweet } from '../legacy';

const row = (id: number, tweetId: string, text: string, createdAt: string, username: string): LegacyTweet => ({
  id,
  tweetId,
  text,
  createdAt,
  username,
});

// An in-memory "old database", in id order.
const OLD: LegacyTweet[] = [
  row(10, '1001', 'First tweet about a convoy', '2026-10-05 12:00:00', 'alice'),
  row(20, '1002', 'RT @dave: Dave says the convoy crossed', '2026-10-05 13:00:00', 'bob'),
  row(30, '1003', 'From an account we do not follow', '2026-10-05 14:00:00', 'carol'),
  row(40, '1004', 'Before the range', '2026-10-01 09:00:00', 'alice'),
  row(50, '1005', 'The live collector already has this one', '2026-10-05 15:00:00', 'alice'),
  row(60, '1006', 'RT @dave: Dave says the convoy crossed', '2026-10-05 16:00:00', 'alice'), // the same retweeted tweet, by another account
];
const source: LegacySource = {
  findStartId: async () => 0,
  page: async (afterId, limit) => OLD.filter((r) => r.id > afterId).slice(0, limit),
};
const range = { from: new Date('2026-10-03T00:00:00Z'), to: new Date('2026-10-10T00:00:00Z') };

async function account(username: string): Promise<number> {
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO twitter_accounts (username, added_via, interval_seconds, next_poll_at) VALUES (${username}, 'test', 3600, now()) RETURNING id::int`;
  return a!.id;
}

describe('legacy tweet import', () => {
  beforeEach(async () => {
    await resetData();
    const alice = await account('Alice'); // the account's own spelling; the old table says "alice"
    await account('bob');
    // the live collector already stored tweet 1005, with its own body
    await sql`INSERT INTO tweets (external_id, account_id, timeline_username, is_retweet, body, published_at, author)
              VALUES ('1005', ${alice}, 'Alice', false, 'THE LIVE VERSION', '2026-10-05 15:00:00+00', 'Alice')`;
  });

  it('imports tweets and retweets of known accounts in the range, and says what it left out', async () => {
    const r = await runLegacyImport({ source, ...range, pageSize: 2 }); // three pages: paging works
    expect(r).toMatchObject({
      scanned: 6,
      inRange: 5,
      retweets: 2,
      unknownAccount: 1,
      unknownNames: ['carol'],
      inserted: 3,
      alreadyThere: 1,
    });
    const rows =
      await sql`SELECT external_id, timeline_username, is_retweet, author, body, url FROM tweets WHERE external_id <> '1005' ORDER BY external_id`;
    expect(rows).toEqual([
      {
        external_id: '1001',
        timeline_username: 'Alice',
        is_retweet: false,
        author: 'Alice',
        body: 'First tweet about a convoy',
        url: 'https://x.com/Alice/status/1001',
      },
      {
        external_id: '1002',
        timeline_username: 'bob',
        is_retweet: true,
        author: 'dave',
        body: 'Dave says the convoy crossed',
        url: 'https://x.com/bob/status/1002',
      },
      {
        external_id: '1006',
        timeline_username: 'Alice',
        is_retweet: true,
        author: 'dave',
        body: 'Dave says the convoy crossed',
        url: 'https://x.com/Alice/status/1006',
      },
    ]);
  });

  it('gives the two retweets of the same tweet the same original key, so analysis counts it once', async () => {
    await runLegacyImport({ source, ...range });
    const keys = await sql`SELECT retweeted_external_id FROM tweets WHERE is_retweet ORDER BY external_id`;
    expect(keys).toHaveLength(2);
    expect(keys[0]!.retweeted_external_id).toBe(keys[1]!.retweeted_external_id);
    expect(keys[0]!.retweeted_external_id).toMatch(/^legacy-rt:/);
  });

  it('never overwrites a tweet the live collector already stored, and is safe to run again', async () => {
    await runLegacyImport({ source, ...range });
    expect((await sql`SELECT body FROM tweets WHERE external_id = '1005'`)[0]!.body).toBe('THE LIVE VERSION');
    const again = await runLegacyImport({ source, ...range });
    expect(again.inserted).toBe(0);
    expect(Number((await sql`SELECT count(*) AS n FROM tweets`)[0]!.n)).toBe(4); // 1005 + the three imported
  });

  it('starts paging from the id the source suggests', async () => {
    const r = await runLegacyImport({ source: { ...source, findStartId: async () => 45 }, ...range });
    expect(r.scanned).toBe(2); // only ids 50 and 60
  });
});

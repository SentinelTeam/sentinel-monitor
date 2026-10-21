import { describe, expect, it } from 'vitest';
import { legacyTime, toLegacyRow, type LegacyTweet } from '../legacy';

const account = { id: 7, username: 'osint_tw' };
const importedAt = new Date('2026-10-10T00:00:00Z');
const old = (over: Partial<LegacyTweet> = {}): LegacyTweet => ({
  id: 1,
  tweetId: '2108622397649907898',
  text: 'Ships near Kinmen &amp; more https://t.co/abc',
  createdAt: '2026-10-09 18:15:30',
  username: 'osint_tw',
  ...over,
});

describe('legacyTime', () => {
  it('reads the old timestamp (no time zone) as UTC', () => {
    expect(legacyTime('2026-10-09 18:15:57').toISOString()).toBe('2026-10-09T18:15:57.000Z');
    expect(legacyTime('2026-10-09 18:15:57.5').toISOString()).toBe('2026-10-09T18:15:57.500Z');
  });
});

describe('toLegacyRow: a tweet', () => {
  const r = toLegacyRow(old(), account, importedAt);
  it('maps the columns the old table has', () => {
    expect(r).toMatchObject({
      externalId: '2108622397649907898',
      accountId: 7,
      timelineUsername: 'osint_tw',
      isRetweet: false,
      retweetedExternalId: null,
      author: 'osint_tw',
      url: 'https://x.com/osint_tw/status/2108622397649907898',
      body: 'Ships near Kinmen & more https://t.co/abc', // entities decoded; t.co stays (the old table has no expansion)
      publishedAt: new Date('2026-10-09T18:15:30Z'),
      collectedAt: importedAt,
    });
  });
  it('leaves what the old table lacks empty', () => {
    expect(r.lang).toBeNull();
    expect(r.inReplyToExternalId).toBeNull();
  });
});

describe('toLegacyRow: a retweet', () => {
  const rt = (text: string, over: Partial<LegacyTweet> = {}) =>
    toLegacyRow(old({ text, ...over }), account, importedAt);

  it('takes the original author and the text without "RT @x: ", and keeps the retweet\'s own id and time', () => {
    const r = rt('RT @Meaningness: Nobility is the wise and just use of power…', { tweetId: '1922284985953783856' });
    expect(r).toMatchObject({
      isRetweet: true,
      author: 'Meaningness',
      body: 'Nobility is the wise and just use of power…',
      externalId: '1922284985953783856',
      timelineUsername: 'osint_tw',
    });
    expect(r.url).toBe('https://x.com/osint_tw/status/1922284985953783856'); // the retweet's page
  });

  it('gives the same key to the same tweet retweeted by different accounts, so analysis counts it once', () => {
    const a = toLegacyRow(
      old({ text: 'RT @Grimezsz: MUSIC VIDEO 01 FRIDAY', tweetId: '1' }),
      { id: 1, username: 'a' },
      importedAt,
    );
    const b = toLegacyRow(
      old({ text: 'RT @Grimezsz: MUSIC VIDEO 01 FRIDAY', tweetId: '2' }),
      { id: 2, username: 'b' },
      importedAt,
    );
    const c = toLegacyRow(
      old({ text: 'RT @grimezsz: MUSIC VIDEO 01 FRIDAY', tweetId: '3' }),
      { id: 3, username: 'c' },
      importedAt,
    );
    expect(a.retweetedExternalId).toBe(b.retweetedExternalId);
    expect(a.retweetedExternalId).toBe(c.retweetedExternalId); // Twitter handles are not case sensitive
    expect(a.retweetedExternalId).toMatch(/^legacy-rt:[0-9a-f]{32}$/);
  });

  it('gives different keys to different tweets', () => {
    expect(rt('RT @x: one').retweetedExternalId).not.toBe(rt('RT @x: two').retweetedExternalId);
    expect(rt('RT @x: same').retweetedExternalId).not.toBe(rt('RT @y: same').retweetedExternalId);
  });

  it('treats text that only looks like a retweet as a tweet, and an empty retweet as one with no body', () => {
    expect(rt('RT this if you agree').isRetweet).toBe(false);
    expect(rt('RT @x: ').body).toBeNull();
  });
});

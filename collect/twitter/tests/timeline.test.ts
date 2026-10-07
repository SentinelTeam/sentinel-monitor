import { describe, expect, it } from 'vitest';
import { publishedAtOf, toTweetRow, type ApiTweet } from '../timeline';

const now = new Date('2026-10-05T00:00:00Z');
const account = { id: 7, username: 'osint_tw' };
const tweet = (over: Partial<ApiTweet> = {}): ApiTweet => ({
  tweet_id: '1975000000000000000',
  created_at: 'Sun Oct 04 20:19:39 +0000 2026',
  text: 'Ships near Kinmen &amp; more https://t.co/abc',
  lang: 'en',
  entities: { urls: [{ url: 'https://t.co/abc', expanded_url: 'https://www.reuters.com/x' }] },
  author: { rest_id: '1', screen_name: 'osint_tw' },
  ...over,
});

describe('toTweetRow', () => {
  it('maps a plain tweet: expanded links, decoded entities, account and url', () => {
    const r = toTweetRow(tweet(), account, now);
    expect(r).toMatchObject({
      externalId: '1975000000000000000',
      accountId: 7,
      timelineUsername: 'osint_tw',
      isRetweet: false,
      author: 'osint_tw',
      body: 'Ships near Kinmen & more https://www.reuters.com/x',
      url: 'https://x.com/osint_tw/status/1975000000000000000',
      lang: 'en',
    });
    expect(r.publishedAt).toEqual(new Date('2026-10-04T20:19:39Z'));
  });

  it("a retweet takes the original's author, full text and url, keeps its own id", () => {
    const original = tweet({ tweet_id: '1974000000000000000', text: 'Full original text', author: { rest_id: '2', screen_name: 'reuters' } });
    const r = toTweetRow(tweet({ text: 'RT @reuters: Full orig…', retweeted_tweet: original }), account, now);
    expect(r).toMatchObject({
      externalId: '1975000000000000000',
      isRetweet: true,
      retweetedExternalId: '1974000000000000000',
      author: 'reuters',
      body: 'Full original text',
      url: 'https://x.com/reuters/status/1974000000000000000',
      timelineUsername: 'osint_tw',
    });
  });

  it('when the original has no text, uses the retweet text without its "RT @x: " prefix', () => {
    const original = tweet({ tweet_id: '1974000000000000000', text: null, author: { rest_id: '2', screen_name: 'reuters' } });
    expect(toTweetRow(tweet({ text: 'RT @reuters: Cut text', retweeted_tweet: original, entities: {} }), account, now).body).toBe('Cut text');
  });

  it('never dates a tweet in the future', () => {
    expect(toTweetRow(tweet({ created_at: 'Mon Oct 05 10:00:00 +0000 2026' }), account, now).publishedAt).toEqual(now);
  });
});

describe('publishedAtOf', () => {
  it('falls back to the time encoded in the snowflake id when created_at is missing', () => {
    // 1975000000000000000 >> 22 = ms since Twitter's epoch (2010-11-04T01:42:54.657Z)
    const expected = new Date(Number((1975000000000000000n >> 22n) + 1288834974657n));
    expect(publishedAtOf(tweet({ created_at: '' }))).toEqual(expected);
    expect(publishedAtOf(tweet({ created_at: 'Thu Jan 01 00:00:00 +0000 1970' }))).toEqual(expected);
  });
});

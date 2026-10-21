import { describe, expect, it } from 'vitest';
import { fillAuthors, publishedAtOf, toTweetRow, type ApiTweet } from '../timeline';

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
    const original = tweet({
      tweet_id: '1974000000000000000',
      text: 'Full original text',
      author: { rest_id: '2', screen_name: 'reuters' },
    });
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
    const original = tweet({
      tweet_id: '1974000000000000000',
      text: null,
      author: { rest_id: '2', screen_name: 'reuters' },
    });
    expect(
      toTweetRow(tweet({ text: 'RT @reuters: Cut text', retweeted_tweet: original, entities: {} }), account, now).body,
    ).toBe('Cut text');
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

// What the API sends since about 2026-10-09 10:00 UTC (seen on Reuters and WhiteHouse): the author has only a rest_id.
describe('fillAuthors', () => {
  const own = { restId: '1879644163769335808', username: 'WhiteHouse' };
  const noName = (rest_id: string) => ({ rest_id, screen_name: null });

  it("gives the timeline's own tweets the account's name", () => {
    const out = fillAuthors(tweet({ author: noName('1879644163769335808') }), own)!;
    expect(out.author.screen_name).toBe('WhiteHouse');
    expect(toTweetRow(out, { id: 1, username: 'WhiteHouse' }, now).url).toBe(
      'https://x.com/WhiteHouse/status/1975000000000000000',
    );
  });

  it("takes a retweet's original author from the RT prefix when the API gives no name", () => {
    const original = tweet({
      tweet_id: '1974000000000000000',
      text: 'Congratulations and welcome to the team',
      author: noName('1542228578'),
    });
    const out = fillAuthors(
      tweet({
        text: 'RT @JDVance: Congratulations and welcome to the te…',
        author: noName('1879644163769335808'),
        retweeted_tweet: original,
      }),
      own,
    )!;
    expect(out.author.screen_name).toBe('WhiteHouse');
    expect(out.retweeted_tweet!.author.screen_name).toBe('JDVance');
    expect(toTweetRow(out, { id: 1, username: 'WhiteHouse' }, now)).toMatchObject({
      isRetweet: true,
      author: 'JDVance',
      url: 'https://x.com/JDVance/status/1974000000000000000',
    });
  });

  it('keeps a name the API does give, and does not change its input', () => {
    const input = tweet({ author: { rest_id: '5', screen_name: 'someone' } });
    expect(fillAuthors(input, own)!.author.screen_name).toBe('someone');
    const nameless = tweet({ author: noName('1879644163769335808') });
    fillAuthors(nameless, own);
    expect(nameless.author.screen_name).toBeNull();
  });

  it('skips what it cannot attribute: a stranger with no name, a retweet whose original is unknown, an entry with no author', () => {
    expect(fillAuthors(tweet({ author: noName('999') }), own)).toBeNull(); // a reply by someone else in the thread
    expect(
      fillAuthors(
        tweet({
          text: 'no prefix here',
          author: noName('1879644163769335808'),
          retweeted_tweet: tweet({ author: noName('2') }),
        }),
        own,
      ),
    ).toBeNull();
    expect(fillAuthors({ ...tweet(), author: undefined as never }, own)).toBeNull();
    expect(
      fillAuthors(tweet({ author: noName('1879644163769335808') }), { restId: null, username: 'WhiteHouse' }),
    ).toBeNull(); // own id unknown: cannot tell
  });
});

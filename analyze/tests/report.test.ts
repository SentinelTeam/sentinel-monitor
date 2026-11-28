import { describe, expect, it } from 'vitest';
import { cleanLink, itemLinks } from '../lib/links';
import { assignDesks, cleanPoints, reportWindow, windowOfDate } from '../steps/report';
import { firstLink, firstOutsideLink, isOutside } from '../lib/links';

describe('reportWindow', () => {
  it('after the report hour, the day that ended today', () => {
    const w = reportWindow(new Date('2026-10-08T07:30:00Z'), 6);
    expect(w.end.toISOString()).toBe('2026-10-08T06:00:00.000Z');
    expect(w.start.toISOString()).toBe('2026-10-07T06:00:00.000Z');
    expect(w.date).toBe('2026-10-08');
  });
  it('before the report hour, the day that ended yesterday', () => {
    const w = reportWindow(new Date('2026-10-08T05:59:00Z'), 6);
    expect(w.date).toBe('2026-10-07');
    expect(w.end.toISOString()).toBe('2026-10-07T06:00:00.000Z');
  });
  it('exactly at the hour counts as after it', () => {
    expect(reportWindow(new Date('2026-10-08T06:00:00Z'), 6).date).toBe('2026-10-08');
  });
  it('crosses month and year boundaries', () => {
    expect(reportWindow(new Date('2027-01-01T03:00:00Z'), 6).date).toBe('2026-12-31');
  });
});

describe('windowOfDate', () => {
  it('is the day that ends on that date at the report hour', () => {
    const w = windowOfDate('2026-10-07', 6);
    expect(w.date).toBe('2026-10-07');
    expect(w.start.toISOString()).toBe('2026-10-06T06:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-10-07T06:00:00.000Z');
  });
});

describe('assignDesks', () => {
  it('puts each item in the biggest of its desks, and those without desks in "other"', () => {
    const desks = assignDesks([
      { id: 1, scopes: ['military', 'country:TWN'] },
      { id: 2, scopes: ['military'] },
      { id: 3, scopes: ['country:TWN', 'military'] },
      { id: 4, scopes: ['ai'] },
      { id: 5, scopes: [] },
    ]);
    expect(Object.fromEntries(desks)).toEqual({ military: [1, 2, 3], ai: [4], other: [5] });
  });
  it('breaks ties alphabetically', () => {
    expect(Object.fromEntries(assignDesks([{ id: 1, scopes: ['b', 'a'] }]))).toEqual({ a: [1] });
  });
});

describe('cleanPoints', () => {
  const item = (id: number) => ({
    id,
    kind: 'news_article' as const,
    source: 's',
    title: `Title ${id}`,
    url: null,
    discussionUrl: null,
    publishedAt: '2026-10-08T00:00:00.000Z',
    summary: `Summary ${id}`,
    importance: 7,
    scopes: [],
  });
  const chunk = [item(1), item(2), item(3)];

  it('keeps valid points and ignores refs it was not given', () => {
    const points = cleanPoints({ points: [{ headline: 'H', text: 'T', items: ['i1', 'i99', 'i2'] }] }, chunk);
    expect(points[0]).toEqual({ headline: 'H', text: 'T', items: [1, 2] });
  });
  it('puts an item in one point only, the first that claims it', () => {
    const points = cleanPoints(
      {
        points: [
          { headline: 'A', text: 'a', items: ['i1'] },
          { headline: 'B', text: 'b', items: ['i1', 'i2'] },
        ],
      },
      chunk,
    );
    expect(points.map((p) => p.items)).toEqual([[1], [2], [3]]); // i3 was left out and gets its own point
  });
  it('drops a point with no valid items, and adds every item the model left out', () => {
    const points = cleanPoints({ points: [{ headline: 'Ghost', text: 't', items: ['i42'] }] }, chunk);
    expect(points.map((p) => p.headline)).toEqual(['Title 1', 'Title 2', 'Title 3']);
    expect(points[0]!.text).toBe('Summary 1');
  });
});

describe('itemLinks', () => {
  const permalink = 'https://www.reddit.com/r/netsec/comments/abc/title/';
  it('a Reddit post that links to an article: the article is the source, its own page the discussion', () => {
    expect(itemLinks('reddit_post', 'https://lava.security/research/x', permalink)).toEqual({
      url: 'https://lava.security/research/x',
      discussionUrl: permalink,
    });
  });
  it('a self post (url is its own page): no separate discussion link', () => {
    expect(itemLinks('reddit_post', permalink, permalink)).toEqual({ url: permalink, discussionUrl: null });
  });
  it('a crosspost with a relative path gets a working link', () => {
    expect(itemLinks('reddit_post', '/r/GPT3/comments/1wxkp0h/benchmark/', permalink)).toEqual({
      url: 'https://www.reddit.com/r/GPT3/comments/1wxkp0h/benchmark/',
      discussionUrl: permalink,
    });
  });
  it('falls back to the post page when the link is not usable', () => {
    expect(itemLinks('reddit_post', 'self', permalink)).toEqual({ url: permalink, discussionUrl: null });
    expect(itemLinks('reddit_post', null, permalink)).toEqual({ url: permalink, discussionUrl: null });
  });
  it('other kinds keep their own url and have no discussion link', () => {
    expect(itemLinks('news_article', 'https://bbc.com/a', null)).toEqual({
      url: 'https://bbc.com/a',
      discussionUrl: null,
    });
    expect(itemLinks('tweet', 'https://x.com/u/status/1', null)).toEqual({
      url: 'https://x.com/u/status/1',
      discussionUrl: null,
    });
    expect(itemLinks('news_article', null, null)).toEqual({ url: null, discussionUrl: null });
  });
});

describe('itemLinks, Hacker News', () => {
  const thread = 'https://news.ycombinator.com/item?id=42';

  it('links to the article, with the story’s page as the discussion', () => {
    expect(itemLinks('news_article', 'https://blog.example/post?utm_source=hn', thread)).toEqual({
      url: 'https://blog.example/post',
      discussionUrl: thread,
    });
  });

  it('links an Ask HN, which has no article, to its page, with no second link', () => {
    expect(itemLinks('news_article', thread, thread)).toEqual({ url: thread, discussionUrl: null });
    expect(itemLinks('news_article', null, thread)).toEqual({ url: thread, discussionUrl: null });
  });
});

describe('itemLinks, comments', () => {
  const own = 'https://www.reddit.com/r/law/comments/1x5st2k/tool_and_target/pgp3tvx/';
  const guardian = 'https://www.theguardian.com/technology/ng-interactive/2026/oct/14/ai-terror-plots-fbi-extremism';
  it("a comment under a link post: the post's link is the source, the comment's page the discussion", () => {
    expect(itemLinks('reddit_comment', own, null, guardian)).toEqual({ url: guardian, discussionUrl: own });
  });
  it("the tracking parameters Reddit adds to the post's link are dropped", () => {
    expect(
      itemLinks('reddit_comment', own, null, `${guardian}?referring_host=Reddit&utm_campaign=guardianacct`),
    ).toEqual({
      url: guardian,
      discussionUrl: own,
    });
  });
  it('under a text post, or a post that links to Reddit itself, the comment keeps its own page', () => {
    const expected = { url: own, discussionUrl: null };
    expect(itemLinks('reddit_comment', own, null, null)).toEqual(expected);
    expect(
      itemLinks('reddit_comment', own, null, 'https://www.reddit.com/r/law/comments/1x5st2k/tool_and_target/'),
    ).toEqual(expected);
    expect(itemLinks('reddit_comment', own, null, '/r/law/comments/abc/x/')).toEqual(expected);
    expect(itemLinks('reddit_comment', own, null, 'https://i.redd.it/abc.jpg')).toEqual(expected);
  });
});

describe('itemLinks, tweets', () => {
  const own = 'https://x.com/Reuters/status/1';
  it('a tweet whose link leads to an article: the article is the source, the tweet the discussion', () => {
    expect(itemLinks('tweet', own, null, 'https://www.reuters.com/world/a')).toEqual({
      url: 'https://www.reuters.com/world/a',
      discussionUrl: own,
    });
  });
  it("the tracking parameters of a short link's target are dropped", () => {
    const target = 'https://www.reuters.com/world/a/?taid=6ad2&utm_campaign=trueAnthem&utm_source=twitter';
    expect(itemLinks('tweet', own, null, target).url).toBe('https://www.reuters.com/world/a/');
    expect(itemLinks('tweet', own, null, 'https://www.cbsnews.com/news/a/?ftag=CNM-00&linkId=1').url).toBe(
      'https://www.cbsnews.com/news/a/',
    );
  });
  it('a tweet with no link, a link that could not be followed, or one that leads back to Twitter keeps its own page', () => {
    const expected = { url: own, discussionUrl: null };
    expect(itemLinks('tweet', own, null, null)).toEqual(expected);
    expect(itemLinks('tweet', own, null, undefined)).toEqual(expected);
    expect(itemLinks('tweet', own, null, 'https://t.co/abc')).toEqual(expected);
    expect(itemLinks('tweet', own, null, 'https://x.com/other/status/2')).toEqual(expected);
  });
});

describe('itemLinks, text posts and the text of comments', () => {
  const permalink = 'https://www.reddit.com/r/edmonton/comments/abc/title/';
  const own = `${permalink}def/`;
  const article = 'https://www.ctvnews.ca/edmonton/article/fire/';
  it('a text post that links to an article in its text stands for the article', () => {
    expect(itemLinks('reddit_post', permalink, permalink, article)).toEqual({ url: article, discussionUrl: permalink });
    expect(itemLinks('reddit_post', 'self', permalink, article)).toEqual({ url: article, discussionUrl: permalink });
  });
  it('a post that already links outside keeps its link, and a link that leads back to Reddit changes nothing', () => {
    expect(itemLinks('reddit_post', 'https://lava.security/x', permalink, article)).toEqual({
      url: 'https://lava.security/x',
      discussionUrl: permalink,
    });
    expect(itemLinks('reddit_post', permalink, permalink, 'https://www.reddit.com/r/x/comments/1/')).toEqual({
      url: permalink,
      discussionUrl: null,
    });
  });
  it('a comment with a link in its own text stands for it', () => {
    expect(itemLinks('reddit_comment', own, null, article)).toEqual({ url: article, discussionUrl: own });
  });
});

describe('firstLink, firstOutsideLink, isOutside', () => {
  it('reads a markdown link, cutting the bracket', () => {
    expect(firstLink('He [detonated](https://www.nbcnews.com/news/a-rcna207675) a bomb')).toBe(
      'https://www.nbcnews.com/news/a-rcna207675',
    );
  });
  it('for Reddit text, passes over links to Reddit and to Twitter pages and takes the first one outside', () => {
    const body =
      'See [this thread](https://www.reddit.com/r/x/comments/1/) and https://x.com/u/status/2 then [CTV](https://ctvnews.ca/a)';
    expect(firstOutsideLink(body)).toBe('https://ctvnews.ca/a');
    expect(firstOutsideLink('only https://redd.it/abc and https://i.redd.it/p.jpg')).toBeNull();
    expect(firstOutsideLink(null)).toBeNull();
  });
  it('isOutside is true only for an address outside Reddit and Twitter', () => {
    expect(isOutside('https://www.reuters.com/a')).toBe(true);
    for (const u of [
      'https://www.reddit.com/r/x/',
      'https://t.co/a',
      'https://x.com/u/status/1',
      '/r/x/comments/1/',
      null,
      '',
    ])
      expect(isOutside(u), String(u)).toBe(false);
  });
});

describe('cleanLink', () => {
  it('drops only the parameters that say where the visitor came from, and keeps the others', () => {
    expect(cleanLink('https://a.test/p?id=7&utm_source=x&fbclid=1&page=2')).toBe('https://a.test/p?id=7&page=2');
    expect(cleanLink('https://a.test/p?utm_medium=x')).toBe('https://a.test/p');
  });
  it('returns an address with none of them exactly as it was', () => {
    for (const u of ['https://a.test', 'https://a.test/p?id=7', 'https://a.test/a%20b?q=%C3%A9', 'not a url'])
      expect(cleanLink(u)).toBe(u);
  });
});

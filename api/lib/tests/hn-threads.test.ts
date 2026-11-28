import { describe, expect, it } from 'vitest';
import { lackThread, withThread } from '../hn-threads';

const thread = 'https://news.ycombinator.com/item?id=42';

describe('lackThread', () => {
  it('names the Hacker News items with no discussion link, and no other item', () => {
    const items = {
      a: { source: 'hn', url: 'https://blog.example/post' },
      b: { source: 'hn', url: 'https://blog.example/other', discussionUrl: thread },
      c: { source: 'rss:bbc', url: 'https://bbc.com/a' },
      d: { source: 'hn', url: thread, discussionUrl: null },
    };
    expect(lackThread(items)).toEqual(['a', 'd']);
  });
});

describe('withThread', () => {
  it('adds the discussion to an article submitted to Hacker News', () => {
    expect(withThread({ source: 'hn', url: 'https://blog.example/post' }, thread)).toEqual({
      source: 'hn',
      url: 'https://blog.example/post',
      discussionUrl: thread,
    });
  });

  it('leaves an Ask HN alone: its address is the discussion', () => {
    const ask = { source: 'hn', url: thread, discussionUrl: null };
    expect(withThread(ask, thread)).toBe(ask);
  });

  it('leaves an item that has a discussion link, or whose story is not known', () => {
    const has = { source: 'hn', url: 'https://blog.example/post', discussionUrl: 'https://example.com/d' };
    expect(withThread(has, thread)).toBe(has);
    const unknown = { source: 'hn', url: 'https://blog.example/post' };
    expect(withThread(unknown, undefined)).toBe(unknown);
  });
});

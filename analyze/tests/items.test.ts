import { describe, expect, it } from 'vitest';
import { ruleOut, type Item } from '../items';

const item = (over: Partial<Item> = {}): Item => ({
  key: 'p1',
  kind: 'reddit_post',
  id: 1,
  source: 'r/worldnews',
  title: 'Explosions reported near Isfahan airbase',
  text: '',
  author: 'someone',
  lang: null,
  publishedAt: new Date(),
  collectedAt: new Date(),
  ...over,
});

describe('ruleOut', () => {
  it('keeps a normal item', () => expect(ruleOut(item())).toBeNull());
  it('skips bot authors', () => expect(ruleOut(item({ author: 'AutoModerator' }))).toBe('bot author'));
  it('skips deleted comments', () => expect(ruleOut(item({ kind: 'reddit_comment', title: null, text: '[deleted]' }))).toBe('deleted'));
  it('skips very short text', () => expect(ruleOut(item({ kind: 'reddit_comment', title: null, text: 'lol same' }))).toBe('too short'));
  it('a removed body does not count toward the length', () =>
    expect(ruleOut(item({ title: 'Short title', text: '[removed]' }))).toBe('too short'));

  it('keeps only the first copy of a retweeted original within a run', () => {
    const seen = new Set<string>();
    const tweet = (key: string, original: string) =>
      item({ key, kind: 'tweet', title: null, text: 'Ships massing near Kinmen, per AIS data', original });
    expect(ruleOut(tweet('t1', '100'), seen)).toBeNull();
    expect(ruleOut(tweet('t2', '100'), seen)).toBe('duplicate retweet');
    expect(ruleOut(tweet('t3', '200'), seen)).toBeNull();
  });

  it('skips items published more than 7 days ago, whatever their collected_at', () => {
    const now = new Date('2026-10-09T12:00:00Z');
    expect(ruleOut(item({ publishedAt: new Date('2026-07-14T00:00:00Z'), collectedAt: now }), new Set(), now)).toBe('stale');
    expect(ruleOut(item({ publishedAt: new Date('2026-10-01T00:00:00Z') }), new Set(), now)).toBe('stale'); // 8 days
    expect(ruleOut(item({ publishedAt: new Date('2026-10-03T00:00:00Z') }), new Set(), now)).toBeNull(); // 6.5 days
  });
  it('a stale tweet does not count as the original of later retweets', () => {
    const now = new Date('2026-10-09T12:00:00Z');
    const seen = new Set<string>();
    expect(ruleOut(item({ original: 'x1', publishedAt: new Date('2026-01-01T00:00:00Z') }), seen, now)).toBe('stale');
    expect(ruleOut(item({ original: 'x1', publishedAt: new Date('2026-10-09T00:00:00Z') }), seen, now)).toBeNull();
  });
});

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
});

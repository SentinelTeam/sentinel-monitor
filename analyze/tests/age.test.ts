// How old a Reddit comment may be: the pure rule, and the enqueue rule that uses it.
import { afterEach, describe, expect, it } from 'vitest';
import type { Item } from '../items';
import { ruleOut } from '../items';
import { PIPELINE } from '../config';
import { isStaleComment } from '../lib/age';

const now = new Date('2026-10-29T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe('isStaleComment', () => {
  it('is stale only when older than the limit', () => {
    expect(isStaleComment(hoursAgo(23), now, 24)).toBe(false);
    expect(isStaleComment(hoursAgo(24), now, 24)).toBe(false); // exactly the limit: still fresh
    expect(isStaleComment(hoursAgo(24.01), now, 24)).toBe(true);
  });
  it('has no limit when it is 0 or less', () => {
    expect(isStaleComment(hoursAgo(1000), now, 0)).toBe(false);
    expect(isStaleComment(hoursAgo(1000), now, -1)).toBe(false);
  });
});

const item = (over: Partial<Item>): Item => ({
  key: 'c1',
  kind: 'reddit_comment',
  id: 1,
  source: 'r/worldnews',
  title: null,
  text: 'The ministry confirmed the strike on the depot and said repairs would take weeks.',
  author: 'someone',
  lang: null,
  publishedAt: now,
  collectedAt: now,
  ...over,
});

describe('ruleOut: a comment is stale after commentMaxAgeHours, other kinds after maxItemAgeDays', () => {
  const original = PIPELINE.commentMaxAgeHours;
  afterEach(() => void (PIPELINE.commentMaxAgeHours = original));

  it('skips a comment older than a day, and keeps a younger one', () => {
    expect(ruleOut(item({ publishedAt: hoursAgo(25) }), new Set(), now)).toBe('stale');
    expect(ruleOut(item({ publishedAt: hoursAgo(23) }), new Set(), now)).toBeNull();
  });
  it('leaves a post, a tweet and a news article alone until a week', () => {
    for (const kind of ['reddit_post', 'tweet', 'news_article'] as const) {
      expect(ruleOut(item({ kind, key: 'x1', publishedAt: hoursAgo(72) }), new Set(), now)).toBeNull();
    }
  });
  it('can be turned off', () => {
    PIPELINE.commentMaxAgeHours = 0;
    expect(ruleOut(item({ publishedAt: hoursAgo(100) }), new Set(), now)).toBeNull();
  });
});

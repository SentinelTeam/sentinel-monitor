import { describe, expect, it } from 'vitest';
import { ItemKind } from '../../api/contract';
import { ITEM_KIND_LABEL, sourceKind, sourceName } from '../lib/format';
import { KIND_CLASS } from './kinds';

describe('kinds of item', () => {
  it('every kind the contract allows has a colour class and a label, so a new kind cannot reach a page without them', () => {
    for (const kind of ItemKind.options) {
      expect(KIND_CLASS[kind], `colour class of ${kind}`).toBeTruthy();
      expect(ITEM_KIND_LABEL[kind], `label of ${kind}`).toBeTruthy();
    }
  });

  it('a 4chan post has its own colour and label, apart from Reddit', () => {
    expect(KIND_CLASS.chan_post).toBe('chan');
    expect(KIND_CLASS.chan_post).not.toBe(KIND_CLASS.reddit_post);
    expect(ITEM_KIND_LABEL.chan_post).toBe('4chan post');
  });

  it('tells a source by its name: r/ is Reddit, @ is X, 4chan/ is 4chan, the rest are news feeds', () => {
    expect(sourceKind('r/worldnews')).toBe('Reddit');
    expect(sourceKind('@WhiteHouse')).toBe('X');
    expect(sourceKind('4chan/g')).toBe('4chan');
    expect(sourceKind('rss:bbc')).toBe('news');
    expect(sourceName('4chan/g')).toBe('4chan/g');
  });
});

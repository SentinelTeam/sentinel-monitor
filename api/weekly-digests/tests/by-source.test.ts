import { describe, expect, it } from 'vitest';
import { sourceGroupKey } from '../../lib/source-group';
import { storylineItems } from '../by-source';

const weekly = {
  sections: [
    {
      label: 'China',
      storylines: [
        {
          id: 'chn.1',
          headline: 'Export controls',
          points: [
            { digestId: 10, pointId: 'a.1' },
            { digestId: 11, pointId: 'a.2' },
          ],
        },
        { id: 'chn.2', headline: 'Carrier drills', points: [{ digestId: 11, pointId: 'b.1' }] },
      ],
    },
    { label: 'AI', storylines: [{ id: 'ai.1', headline: 'A new model', points: [{ digestId: 12, pointId: 'gone' }] }] },
  ],
  points: {
    '10/a.1': { items: [{ key: '10/n1' }, { key: '10/n2' }] },
    '11/a.2': { items: [{ key: '11/n3' }] },
    '11/b.1': { items: [{ key: '11/n3' }, { key: '11/n4' }] },
  },
};

describe('storylineItems', () => {
  it('gives each item once, in the page’s order, with its storyline; an item behind two storylines goes to the first', () => {
    expect(storylineItems(weekly).map((x) => [x.item.key, x.storyline.id, x.storyline.desk])).toEqual([
      ['10/n1', 'chn.1', 'China'],
      ['10/n2', 'chn.1', 'China'],
      ['11/n3', 'chn.1', 'China'],
      ['11/n4', 'chn.2', 'China'],
    ]);
  });

  it('skips a daily point the weekly no longer knows', () => {
    expect(storylineItems(weekly).some((x) => x.storyline.id === 'ai.1')).toBe(false);
  });
});

describe('sourceGroupKey', () => {
  it('keeps a news feed as its own group and puts accounts, subreddits and boards in one group each', () => {
    expect(['rss:ecns', 'gdelt', '@Reuters', 'r/china_irl', '4chan/k'].map(sourceGroupKey)).toEqual([
      'rss:ecns',
      'gdelt',
      'X',
      'Reddit',
      '4chan',
    ]);
  });
});

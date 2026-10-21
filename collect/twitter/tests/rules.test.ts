import { describe, expect, it } from 'vitest';
import * as page from '../../../frontend/settings/twitter';
import { clampInterval, INTERVAL_SECONDS, listNameOf, TIER_BOUNDS, tierOf } from '../rules';

describe('listNameOf', () => {
  it('keeps the names of the lists we have', () => {
    for (const name of ['ca_users', 'ai-more-dakka', 'nuno-following', 'russia-ukraine-nato'])
      expect(listNameOf(name)).toBe(name);
  });
});

describe('tierOf', () => {
  it('takes the highest tier of the lists', () => {
    expect(tierOf(['econ', 'signal'])).toBe(0);
    expect(tierOf(['econ'])).toBe(1);
    expect(tierOf(['nuno-following'])).toBe(2);
    expect(tierOf([])).toBe(2);
  });
});

describe('intervals', () => {
  it("start inside their tier's range", () => {
    for (const tier of [0, 1, 2]) expect(clampInterval(INTERVAL_SECONDS[tier]!, tier)).toBe(INTERVAL_SECONDS[tier]);
  });

  it('are moved into the range of a new tier', () => {
    expect(clampInterval(6 * 3600, 0)).toBe(TIER_BOUNDS[0]![1]);
    expect(clampInterval(60, 2)).toBe(TIER_BOUNDS[2]![0]);
    expect(clampInterval(3600, 1)).toBe(3600);
  });
});

// The settings page names a list in the address of a request, so it keeps a copy of listNameOf; they must say the same.
describe('the same list names as the settings page', () => {
  it('listNameOf', () => {
    for (const text of [' AI Safety_news ', '!!!', 'econ', '--a--', 'Ünï', 'ca_users', '_x_'])
      expect(page.listNameOf(text)).toBe(listNameOf(text));
  });
});

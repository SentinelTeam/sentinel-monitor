import { describe, expect, it } from 'vitest';
import { tabHref, tabOf } from './analysisTabs';

describe('tabOf', () => {
  it('opens the tab named', () => {
    expect(tabOf('usage')).toBe('usage');
    expect(tabOf('rules')).toBe('rules');
  });
  it('opens Models when there is none, or it is not a tab', () => {
    expect(tabOf(undefined)).toBe('models');
    expect(tabOf('')).toBe('models');
    expect(tabOf('nonsense')).toBe('models');
  });
  it('takes the first of a repeated value', () => {
    expect(tabOf(['usage', 'rules'])).toBe('usage');
    expect(tabOf([])).toBe('models');
  });
});

describe('tabHref', () => {
  it('gives the plain address for the first tab and ?tab= for the others', () => {
    expect(tabHref('models')).toBe('/settings/analysis');
    expect(tabHref('usage')).toBe('/settings/analysis?tab=usage');
  });
});

import { describe, expect, it } from 'vitest';
import { deskLabel } from './schema';

describe('deskLabel', () => {
  it('names countries the way people say them', () => {
    expect(deskLabel('country:IRN')).toBe('Iran');
    expect(deskLabel('country:CHN')).toBe('China');
    expect(deskLabel('country:USA')).toBe('United States');
  });
  it('labels topic desks', () => {
    expect(deskLabel('ai')).toBe('AI');
    expect(deskLabel('biosecurity')).toBe('Biosecurity');
  });
  it('falls back to the raw code for an unknown country', () => {
    expect(deskLabel('country:XXX')).toBe('XXX');
  });
});

import { describe, expect, it } from 'vitest';
import { tagLabel } from '../tags';

describe('tagLabel', () => {
  it('names countries the way people say them', () => {
    expect(tagLabel('country:IRN')).toBe('Iran');
    expect(tagLabel('country:CHN')).toBe('China');
    expect(tagLabel('country:USA')).toBe('United States');
  });
  it('labels topics', () => {
    expect(tagLabel('ai')).toBe('AI');
    expect(tagLabel('biosecurity')).toBe('Biosecurity');
  });
  it('falls back to the raw code for an unknown country', () => {
    expect(tagLabel('country:XXX')).toBe('XXX');
  });
});

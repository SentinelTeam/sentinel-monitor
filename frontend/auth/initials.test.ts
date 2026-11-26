import { describe, expect, it } from 'vitest';
import { initials } from './initials';

describe('initials', () => {
  it('takes the first letter of the first and the last name', () => {
    expect(initials('Ada Lovelace', 'ada@example.com')).toBe('AL');
    expect(initials('  ada  king   lovelace ', 'ada@example.com')).toBe('AL');
  });
  it('takes two letters of a single name', () => {
    expect(initials('Developer', 'dev@localhost')).toBe('DE');
  });
  it('falls back to the address when there is no name', () => {
    expect(initials('', 'grace@example.com')).toBe('GR');
    expect(initials(null, 'grace@example.com')).toBe('GR');
  });
});

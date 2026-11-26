import { describe, expect, it } from 'vitest';
import { atLeast, isRole, roleOf, ROLES } from '../roles';

describe('roles', () => {
  it('go from the least to the most', () => {
    expect(ROLES).toEqual(['reader', 'analyst', 'admin']);
  });

  it('atLeast says whether a role is enough', () => {
    expect(atLeast('admin', 'reader')).toBe(true);
    expect(atLeast('analyst', 'analyst')).toBe(true);
    expect(atLeast('reader', 'analyst')).toBe(false);
    expect(atLeast('analyst', 'admin')).toBe(false);
  });

  it('isRole knows only the three', () => {
    expect(['reader', 'analyst', 'admin'].every(isRole)).toBe(true);
    for (const v of ['user', 'Admin', '', null, undefined, 3]) expect(isRole(v)).toBe(false);
  });

  it('roleOf reads what is stored: nothing or the unknown is a reader, several is the highest', () => {
    expect(roleOf('analyst')).toBe('analyst');
    expect(roleOf(null)).toBe('reader');
    expect(roleOf(undefined)).toBe('reader');
    expect(roleOf('')).toBe('reader');
    expect(roleOf('user')).toBe('reader'); // Better Auth's own default word is not one of ours
    expect(roleOf('reader,admin')).toBe('admin');
    expect(roleOf(' analyst , reader ')).toBe('analyst');
  });
});

import { describe, expect, it } from 'vitest';
import type { ApiUser } from '../../api/contract';
import { rightsOn } from './users';

const user = (over: Partial<ApiUser> = {}): ApiUser => ({
  id: 'u1',
  email: 'ana@gmail.com',
  name: 'Ana',
  role: 'reader',
  banned: false,
  banReason: null,
  createdAt: '2026-10-16T10:00:00.000Z',
  ...over,
});

describe('rightsOn', () => {
  it('lets an administrator change and ban another person, an administrator too', () => {
    expect(rightsOn(user(), 'boss@sentinel-team.org')).toEqual({ role: true, ban: true, you: false });
    expect(rightsOn(user({ role: 'admin' }), 'boss@sentinel-team.org')).toEqual({ role: true, ban: true, you: false });
  });
  it('not oneself, whatever the capitalisation', () => {
    expect(rightsOn(user({ email: 'Boss@Sentinel-Team.org' }), 'boss@sentinel-team.org')).toEqual({
      role: false,
      ban: false,
      you: true,
    });
  });
});

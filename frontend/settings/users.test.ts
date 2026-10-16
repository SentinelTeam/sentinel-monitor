import { describe, expect, it } from 'vitest';
import type { ApiUser } from '../../api/contract';
import { rightsOn } from './users';

const user = (over: Partial<ApiUser> = {}): ApiUser => ({ id: 'u1', email: 'ana@gmail.com', name: 'Ana', role: 'reader', banned: false, banReason: null, createdAt: '2026-10-16T10:00:00.000Z', fixedAdmin: false, ...over });

describe('rightsOn', () => {
  it('lets an administrator change and ban an ordinary person', () => {
    expect(rightsOn(user(), 'boss@sentinel-team.org')).toEqual({ role: true, ban: true, why: null });
  });
  it('not oneself, whatever the capitalisation', () => {
    expect(rightsOn(user({ email: 'Boss@Sentinel-Team.org' }), 'boss@sentinel-team.org')).toEqual({ role: false, ban: false, why: 'you' });
  });
  it('not an address fixed in .env', () => {
    const r = rightsOn(user({ fixedAdmin: true, role: 'admin' }), 'boss@sentinel-team.org');
    expect(r).toMatchObject({ role: false, ban: false });
    expect(r.why).toContain('AUTH_ADMIN_EMAILS');
  });
});

import { describe, expect, it } from 'vitest';
import { authorize, everyone, originAllowed, type Me } from './access';

const analyst: Me = { email: 'ana@sentinel-team.org', name: 'Ana', admin: false };
const admin: Me = { email: 'boss@sentinel-team.org', name: 'Boss', admin: true };

describe('authorize', () => {
  it('asks nobody who is not signed in', () => {
    for (const m of ['GET', 'POST', 'DELETE']) expect(authorize(null, m, '/twitter/accounts')).toBe(401);
    expect(authorize(null, 'GET', '/items')).toBe(401);
  });

  it('lets anyone signed in read anything', () => {
    for (const p of ['/items', '/twitter/accounts', '/twitter/asks/14', '/digests/latest', '/me']) expect(authorize(analyst, 'GET', p)).toBe('ok');
    expect(authorize(analyst, 'HEAD', '/items')).toBe('ok');
  });

  it('lets anyone signed in start and cancel an ask', () => {
    expect(authorize(analyst, 'POST', '/twitter/asks')).toBe('ok');
    expect(authorize(analyst, 'DELETE', '/twitter/asks/14')).toBe('ok');
  });

  it('leaves the changes to the accounts and lists to the admins', () => {
    for (const [m, p] of [['POST', '/twitter/accounts'], ['PATCH', '/twitter/accounts/Alice'], ['DELETE', '/twitter/accounts/Alice'], ['PUT', '/twitter/lists/econ'], ['DELETE', '/twitter/lists/econ']] as const) {
      expect(authorize(analyst, m, p)).toBe(403);
      expect(authorize(admin, m, p)).toBe('ok');
    }
  });

  it('refuses any change it does not name, even for an admin', () => {
    expect(authorize(admin, 'POST', '/items')).toBe(403);
    expect(authorize(admin, 'PUT', '/twitter/something')).toBe(403);
    expect(authorize(admin, 'DELETE', '/')).toBe(403);
    expect(authorize(admin, 'POST', '/digests/latest')).toBe(403);
  });
});

describe('originAllowed', () => {
  const ours = ['https://monitor.sentinel-team.org'];
  it('lets through our own origin, and a request with none (not a browser)', () => {
    expect(originAllowed('https://monitor.sentinel-team.org', ours)).toBe(true);
    expect(originAllowed(undefined, ours)).toBe(true);
  });
  it('refuses any other origin, look-alikes included', () => {
    for (const o of ['https://evil.test', 'http://monitor.sentinel-team.org', 'https://monitor.sentinel-team.org.evil.test', 'null']) expect(originAllowed(o, ours)).toBe(false);
  });
});

describe('everyone', () => {
  it('is an administrator, for a developer machine and for tests', async () => {
    expect(await everyone(new Headers())).toMatchObject({ admin: true });
  });
});

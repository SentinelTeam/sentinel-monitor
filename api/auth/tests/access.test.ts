import { describe, expect, it } from 'vitest';
import { authorize, everyone, originAllowed, refusal, requiredRole, type Me } from '../access';
import { ROLES, type Role } from '../roles';

const as = (role: Role): Me => ({ email: `${role}@sentinel-team.org`, name: role, role });

// Every request the pages make, and the least role that may make it.
const TABLE: [string, string, Role][] = [
  ['GET', '/me', 'reader'],
  ['GET', '/digests', 'reader'],
  ['GET', '/digests/latest', 'reader'],
  ['GET', '/digests/2026-10-15', 'reader'],
  ['GET', '/weekly-digests', 'reader'],
  ['GET', '/weekly-digests/latest', 'reader'],
  ['GET', '/forecast-questions', 'reader'],
  ['GET', '/map', 'reader'],
  ['GET', '/map/IRN', 'reader'],
  ['GET', '/trends', 'reader'],
  ['GET', '/items', 'analyst'],
  ['GET', '/possibly-new', 'reader'],
  ['GET', '/country-leads', 'analyst'],
  ['GET', '/possibly-new-chan', 'analyst'],
  ['GET', '/twitter/asks', 'analyst'],
  ['GET', '/twitter/asks/14', 'analyst'],
  ['POST', '/twitter/asks', 'analyst'],
  ['DELETE', '/twitter/asks/14', 'analyst'],
  ['GET', '/web-search', 'analyst'],
  ['GET', '/lookups', 'analyst'],
  ['GET', '/lookups/3', 'analyst'],
  ['POST', '/lookups', 'analyst'],
  ['DELETE', '/lookups/3', 'analyst'],
  ['GET', '/research', 'analyst'],
  ['GET', '/research/3', 'analyst'],
  ['POST', '/research', 'analyst'],
  ['PUT', '/forecast-questions/7/rating', 'analyst'],
  ['POST', '/reader-actions', 'reader'],
  ['DELETE', '/research/3', 'analyst'],
  ['GET', '/twitter/lists', 'analyst'],
  ['GET', '/twitter/accounts', 'admin'],
  ['POST', '/twitter/accounts', 'admin'],
  ['PATCH', '/twitter/accounts/Alice', 'admin'],
  ['DELETE', '/twitter/accounts/Alice', 'admin'],
  ['PUT', '/twitter/lists/econ', 'admin'],
  ['DELETE', '/twitter/lists/econ', 'admin'],
  ['GET', '/users', 'admin'],
  ['PATCH', '/users/u1', 'admin'],
  ['POST', '/users/u1/ban', 'admin'],
  ['POST', '/users/u1/unban', 'admin'],
];

describe('requiredRole', () => {
  it.each(TABLE)('%s %s needs %s', (method, path, role) => {
    expect(requiredRole(method, path)).toBe(role);
  });

  it('refuses to everyone a change that nobody has opened', () => {
    for (const [m, p] of [
      ['POST', '/items'],
      ['POST', '/possibly-new'],
      ['POST', '/possibly-new/12/feedback'], // the answers are switched off
      ['DELETE', '/possibly-new/12'],
      ['PUT', '/twitter/something'],
      ['DELETE', '/'],
      ['POST', '/digests/latest'],
      ['PATCH', '/me'],
    ] as const) {
      expect(requiredRole(m, p)).toBeNull();
    }
  });

  it('asks only the least for a page that does not exist: it will answer 404', () => {
    expect(requiredRole('GET', '/nothing-here')).toBe('reader');
  });
});

describe('authorize', () => {
  it('lets a stranger read what a reader reads, and nothing else', () => {
    for (const [m, p, needs] of TABLE) {
      const open = m === 'GET' && needs === 'reader' && p !== '/me';
      expect(authorize(null, m, p), `${m} ${p}`).toBe(open ? 'ok' : 401);
    }
    expect(authorize(null, 'GET', '/nothing-here')).toBe(401);
    expect(authorize(null, 'POST', '/digests/latest')).toBe(401);
  });

  it.each(ROLES)('lets a %s do exactly what its role is enough for', (role) => {
    for (const [m, p, needs] of TABLE) {
      const enough = ROLES.indexOf(role) >= ROLES.indexOf(needs);
      expect([m, p, authorize(as(role), m, p)]).toEqual([m, p, enough ? 'ok' : 403]);
    }
  });

  it('refuses a change nobody has opened, even to an administrator', () => {
    expect(authorize(as('admin'), 'POST', '/items')).toBe(403);
    expect(authorize(as('admin'), 'DELETE', '/')).toBe(403);
  });

  it('lets HEAD do what GET does', () => {
    expect(authorize(as('reader'), 'HEAD', '/digests')).toBe('ok');
    expect(authorize(as('reader'), 'HEAD', '/items')).toBe(403);
  });
});

describe('refusal', () => {
  it('says what the person lacks', () => {
    expect(refusal('GET', '/users')).toBe('only an administrator can do this');
    expect(refusal('GET', '/items')).toBe('this needs the analyst role');
    expect(refusal('POST', '/items')).toBe('not allowed');
  });
});

describe('originAllowed', () => {
  const ours = ['https://monitor.sentinel-team.org'];
  it('lets through our own origin, and a request with none (not a browser)', () => {
    expect(originAllowed('https://monitor.sentinel-team.org', ours)).toBe(true);
    expect(originAllowed(undefined, ours)).toBe(true);
  });
  it('refuses any other origin, look-alikes included', () => {
    for (const o of [
      'https://evil.test',
      'http://monitor.sentinel-team.org',
      'https://monitor.sentinel-team.org.evil.test',
      'null',
    ])
      expect(originAllowed(o, ours)).toBe(false);
  });
});

describe('everyone', () => {
  it('is an administrator, for a developer machine and for tests', async () => {
    expect(await everyone(new Headers())).toMatchObject({ role: 'admin' });
  });
});

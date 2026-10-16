// The Users routes over HTTP, with a store that only records what it was asked, and a login that is a header (x-test-user: reader, analyst, admin).
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { Authenticate } from './auth/access';
import { ApiUserList } from './contract';
import { mockSource } from './mock/source';
import { noUsers, type UserStore } from './users';

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  return who === 'admin' || who === 'analyst' || who === 'reader' ? { email: `${who}@example.org`, name: who, role: who } : null;
};

let calls: [string, ...unknown[]][] = [];
let setRoleResult: Awaited<ReturnType<UserStore['setRole']>> = 'ok';
let banResult: Awaited<ReturnType<UserStore['ban']>> = 'ok';
let unbanResult: Awaited<ReturnType<UserStore['unban']>> = 'ok';
const EMAILS: Record<string, string> = { u1: 'ana@example.org', me: 'admin@example.org' };
const store: UserStore = {
  ...noUsers,
  list: async () => [
    { id: 'u1', email: 'ana@example.org', name: 'Ana', role: 'reader', banned: false, banReason: null, createdAt: '2026-10-16T10:00:00.000Z', fixedAdmin: false },
    { id: 'me', email: 'admin@example.org', name: 'Boss', role: 'admin', banned: false, banReason: null, createdAt: '2026-10-15T10:00:00.000Z', fixedAdmin: true },
  ],
  setRole: async (...a) => (calls.push(['setRole', ...a]), setRoleResult),
  ban: async (...a) => (calls.push(['ban', ...a]), banResult),
  unban: async (...a) => (calls.push(['unban', ...a]), unbanResult),
  emailOf: async (id) => EMAILS[id] ?? null,
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, { authenticate, users: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  calls = [];
  setRoleResult = banResult = unbanResult = 'ok';
});

const send = async (method: string, path: string, body?: unknown, who: string | null = 'admin') => {
  const res = await fetch(base + path, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(who && { 'x-test-user': who }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

describe('who may', () => {
  const requests: [string, string, unknown][] = [['GET', '/users', undefined], ['PATCH', '/users/u1', { role: 'analyst' }], ['POST', '/users/u1/ban', {}], ['POST', '/users/u1/unban', {}]];

  it.each(requests)('%s %s: nobody is a 401, a reader or an analyst a 403, and nothing is changed', async (method, path, body) => {
    expect((await send(method, path, body, null)).status).toBe(401);
    for (const who of ['reader', 'analyst']) {
      const r = await send(method, path, body, who);
      expect(r.status).toBe(403);
      expect(r.body.error).toBe('only an administrator can do this');
    }
    expect(calls).toEqual([]);
  });
});

describe('GET /users', () => {
  it('lists the people, in the contract, with who is fixed in .env', async () => {
    const r = await send('GET', '/users');
    expect(r.status).toBe(200);
    expect(ApiUserList.parse(r.body).users.map((u) => [u.email, u.role, u.fixedAdmin])).toEqual([['ana@example.org', 'reader', false], ['admin@example.org', 'admin', true]]);
  });
});

describe('PATCH /users/:id', () => {
  it('sets a role', async () => {
    expect((await send('PATCH', '/users/u1', { role: 'analyst' })).body).toEqual({ id: 'u1', role: 'analyst' });
    expect(calls).toEqual([['setRole', 'u1', 'analyst']]);
  });

  it.each([[{ role: 'boss' }, 'role'], [{}, 'role'], [{ role: 'admin', extra: 1 }, 'extra'], [{ role: ['admin'] }, 'role']])('refuses %j', async (body, why) => {
    const r = await send('PATCH', '/users/u1', body);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain(why);
    expect(calls).toEqual([]);
  });

  it('refuses a bad id, says 404 for nobody, and 409 for an address that is fixed in .env', async () => {
    expect((await send('PATCH', '/users/bad%20id', { role: 'analyst' })).status).toBe(400);
    setRoleResult = 'unknown';
    expect((await send('PATCH', '/users/nope', { role: 'analyst' })).status).toBe(404);
    setRoleResult = 'fixed';
    const r = await send('PATCH', '/users/u1', { role: 'reader' });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('AUTH_ADMIN_EMAILS');
  });

  it('does not let an administrator change their own role', async () => {
    const r = await send('PATCH', '/users/me', { role: 'reader' });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('you cannot change your own role');
    expect(calls).toEqual([]);
  });
});

describe('ban and unban', () => {
  it('bans with or without a reason', async () => {
    expect((await send('POST', '/users/u1/ban', { reason: 'spam' })).body).toEqual({ id: 'u1', banned: true });
    expect((await send('POST', '/users/u1/ban', {})).status).toBe(200);
    expect(calls).toEqual([['ban', 'u1', 'spam'], ['ban', 'u1', null]]);
  });

  it('refuses a reason that is too long, 404 for nobody, 409 for an address of .env, and 409 for oneself', async () => {
    expect((await send('POST', '/users/u1/ban', { reason: 'x'.repeat(301) })).status).toBe(400);
    banResult = 'unknown';
    expect((await send('POST', '/users/nope/ban', {})).status).toBe(404);
    banResult = 'fixed';
    expect((await send('POST', '/users/u1/ban', {})).status).toBe(409);
    calls = [];
    const self = await send('POST', '/users/me/ban', {});
    expect(self.status).toBe(409);
    expect(self.body.error).toBe('you cannot ban yourself');
    expect(calls).toEqual([]);
  });

  it('unbans, and says 404 for nobody', async () => {
    expect((await send('POST', '/users/u1/unban')).body).toEqual({ id: 'u1', banned: false });
    unbanResult = 'unknown';
    expect((await send('POST', '/users/nope/unban')).status).toBe(404);
  });
});

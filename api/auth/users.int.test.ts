// The Users routes with the real login on a real database: an administrator changes a role or bans, and the effect is at the next request
// of the person, with the same cookie. Google is not called.
import { toNodeHandler } from 'better-auth/node';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { signedToken } from '../../test/auth';
import { resetData } from '../../test/db';
import { createApp } from '../app';
import { mockSource } from '../mock/source';
import { dbUsers } from '../users';
import { createAuth } from './auth';
import { betterAuthenticate } from './better';

const SECRET = 'a-secret-for-the-tests-only-0123456789abcdef';
const ORIGIN = 'http://localhost:3105';
const env = {
  BETTER_AUTH_SECRET: SECRET,
  BETTER_AUTH_URL: ORIGIN,
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
};
const auth = createAuth(env);

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
let ctx: Awaited<typeof auth.$context>;
beforeAll(async () => {
  ctx = await auth.$context;
  server = createApp(mockSource, {
    authenticate: betterAuthenticate(auth),
    authRoutes: toNodeHandler(auth),
    allowedOrigins: [ORIGIN],
    users: dbUsers(),
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(resetData);

interface Person {
  id: string;
  cookie: string;
}
async function person(email: string, role?: string): Promise<Person> {
  const made = await ctx.internalAdapter.createOAuthUser(
    { email, name: email, emailVerified: true },
    { accountId: `g-${email}`, providerId: 'google' },
  );
  if (role) await sql`UPDATE auth_user SET role = ${role} WHERE id = ${made.user.id}`;
  const session = await ctx.internalAdapter.createSession(made.user.id);
  return {
    id: made.user.id,
    cookie: `${ctx.authCookies.sessionToken.name}=${await signedToken(session.token, SECRET)}`,
  };
}
const call = async (
  method: string,
  path: string,
  who: Person | null,
  body?: unknown,
  origin: string | null = ORIGIN,
) => {
  const headers: Record<string, string> = {
    ...(who && { cookie: who.cookie }),
    ...(origin && { origin }),
    ...(body !== undefined && { 'content-type': 'application/json' }),
  };
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

describe('listing', () => {
  it('shows everyone, newest first, with the role and the ban', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    await person('ana@gmail.com', 'analyst');
    const r = await call('GET', '/users', boss);
    expect(r.status).toBe(200);
    expect(
      r.body.users.map((u: { email: string; role: string; banned: boolean }) => [u.email, u.role, u.banned]),
    ).toEqual([
      ['ana@gmail.com', 'analyst', false],
      ['boss@sentinel-team.org', 'admin', false],
    ]);
  });
});

describe('changing a role', () => {
  it('takes effect at the next request of the person, with the same cookie, both ways', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    const ana = await person('ana@gmail.com'); // a reader
    expect((await call('GET', '/items', ana)).status).toBe(403);
    expect((await call('PATCH', `/users/${ana.id}`, boss, { role: 'analyst' })).body).toEqual({
      id: ana.id,
      role: 'analyst',
    });
    expect((await call('GET', '/items', ana)).status).toBe(200);
    expect((await call('GET', '/twitter/accounts', ana)).status).toBe(403);
    await call('PATCH', `/users/${ana.id}`, boss, { role: 'admin' });
    expect((await call('GET', '/twitter/accounts', ana)).status).toBe(200);
    expect((await call('GET', '/users', ana)).status).toBe(200); // a person made an admin in the app can use the Users screen
    await call('PATCH', `/users/${ana.id}`, boss, { role: 'reader' });
    expect((await call('GET', '/items', ana)).status).toBe(403);
    expect((await call('GET', '/digests', ana)).status).toBe(200);
  });

  it('is for administrators: a reader or an analyst is refused, and so is a request from another site', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    const ana = await person('ana@gmail.com', 'analyst');
    const reader = await person('reader@gmail.com');
    expect((await call('PATCH', `/users/${reader.id}`, ana, { role: 'analyst' })).status).toBe(403);
    expect((await call('PATCH', `/users/${reader.id}`, reader, { role: 'admin' })).status).toBe(403); // not even one's own
    expect((await call('PATCH', `/users/${reader.id}`, boss, { role: 'analyst' }, 'https://evil.test')).status).toBe(
      403,
    );
    expect((await sql`SELECT role FROM auth_user WHERE id = ${reader.id}`)[0]!.role).toBe('reader');
  });

  it('does not let an administrator change their own role, but lets one demote another administrator', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    const chief = await person('chief@sentinel-team.org', 'admin');
    expect((await call('PATCH', `/users/${boss.id}`, boss, { role: 'reader' })).body.error).toBe(
      'you cannot change your own role',
    );
    expect((await call('GET', '/users', boss)).status).toBe(200); // still an administrator: there is always one left
    expect((await call('PATCH', `/users/${chief.id}`, boss, { role: 'reader' })).body).toEqual({
      id: chief.id,
      role: 'reader',
    });
    expect((await call('GET', '/users', chief)).status).toBe(403);
  });
});

describe('banning', () => {
  it('ends the sessions, makes the person nobody at once, and can be undone', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    const ana = await person('ana@gmail.com', 'analyst');
    expect((await call('GET', '/items', ana)).status).toBe(200);
    expect((await call('POST', `/users/${ana.id}/ban`, boss, { reason: 'spam' })).body).toEqual({
      id: ana.id,
      banned: true,
    });
    expect((await call('GET', '/items', ana)).status).toBe(401);
    expect((await sql`SELECT 1 FROM auth_session WHERE "userId" = ${ana.id}`).length).toBe(0);
    expect((await sql`SELECT banned, "banReason" FROM auth_user WHERE id = ${ana.id}`)[0]).toEqual({
      banned: true,
      banReason: 'spam',
    });
    await expect(ctx.internalAdapter.createSession(ana.id)).rejects.toThrow(); // and cannot sign in again
    expect((await call('GET', '/users', boss)).body.users.find((u: { id: string }) => u.id === ana.id)).toMatchObject({
      banned: true,
      banReason: 'spam',
    });

    expect((await call('POST', `/users/${ana.id}/unban`, boss, {})).body).toEqual({ id: ana.id, banned: false });
    const again = await ctx.internalAdapter.createSession(ana.id);
    expect(again.userId).toBe(ana.id);
    expect((await sql`SELECT banned, "banReason" FROM auth_user WHERE id = ${ana.id}`)[0]).toEqual({
      banned: false,
      banReason: null,
    });
  });

  it('does not ban oneself, may ban another administrator, and nobody who is not an administrator bans anyone', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    const chief = await person('chief@sentinel-team.org', 'admin');
    const ana = await person('ana@gmail.com', 'analyst');
    expect((await call('POST', `/users/${boss.id}/ban`, boss, {})).body.error).toBe('you cannot ban yourself');
    expect((await call('POST', `/users/${boss.id}/ban`, ana, {})).status).toBe(403);
    expect((await call('POST', `/users/${chief.id}/ban`, boss, {})).status).toBe(200);
    expect((await call('GET', '/users', chief)).status).toBe(401); // banned: nobody
    expect((await call('GET', '/users', boss)).status).toBe(200);
  });

  it('says 404 for a person who does not exist', async () => {
    const boss = await person('boss@sentinel-team.org', 'admin');
    expect((await call('PATCH', '/users/nobody-here', boss, { role: 'analyst' })).status).toBe(404);
    expect((await call('POST', '/users/nobody-here/ban', boss, {})).status).toBe(404);
    expect((await call('POST', '/users/nobody-here/unban', boss, {})).status).toBe(404);
  });
});

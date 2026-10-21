// The whole login over HTTP, on a real database: the real Better Auth mounted in the real app, real signed session cookies, the real
// guard. Google itself is not called (the sign-in only gets as far as the address it would send the browser to).
import { toNodeHandler } from 'better-auth/node';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { signedToken } from '../../test/auth';
import { resetData } from '../../test/db';
import { createApp } from '../app';
import { mockSource } from '../mock/source';
import { dbTwitter } from '../twitter-accounts';
import { createAuth } from './auth';
import { betterAuthenticate } from './better';

const SECRET = 'a-secret-for-the-tests-only-0123456789abcdef';
const ORIGIN = 'http://localhost:3105';
const env = {
  BETTER_AUTH_SECRET: SECRET,
  BETTER_AUTH_URL: ORIGIN,
  GOOGLE_CLIENT_ID: 'test-client-id',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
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
    twitter: dbTwitter,
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(resetData);

async function cookieOf(email: string, role?: string): Promise<string> {
  const made = await ctx.internalAdapter.createOAuthUser(
    { email, name: email, emailVerified: true },
    { accountId: `g-${email}`, providerId: 'google' },
  );
  if (role) await sql`UPDATE auth_user SET role = ${role} WHERE id = ${made.user.id}`;
  const session = await ctx.internalAdapter.createSession(made.user.id);
  return `${ctx.authCookies.sessionToken.name}=${await signedToken(session.token, SECRET)}`;
}

const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

describe('the login over HTTP', () => {
  it('says who is signed in at /me, and refuses nobody, a forged cookie and a cookie of a session that does not exist', async () => {
    expect((await call('GET', '/me', { cookie: await cookieOf('ana@sentinel-team.org') })).body).toEqual({
      email: 'ana@sentinel-team.org',
      name: 'ana@sentinel-team.org',
      role: 'reader',
      admin: false,
    });
    expect(
      (await call('GET', '/me', { cookie: await cookieOf('boss@sentinel-team.org', 'admin') })).body,
    ).toMatchObject({ role: 'admin', admin: true });
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/me', { cookie: `${ctx.authCookies.sessionToken.name}=abc.def` })).status).toBe(401);
    expect(
      (
        await call('GET', '/me', {
          cookie: `${ctx.authCookies.sessionToken.name}=${await signedToken('nobody-has-this', SECRET)}`,
        })
      ).status,
    ).toBe(401);
  });

  it("reaches Better Auth's own routes without a person: the session of nobody is null, and of a person is theirs", async () => {
    expect(await call('GET', '/api/auth/get-session')).toEqual({ status: 200, body: null });
    const r = await call('GET', '/api/auth/get-session', { cookie: await cookieOf('ana@sentinel-team.org') });
    expect(r.body.user.email).toBe('ana@sentinel-team.org');
  });

  it('starts the Google sign-in: the address it would send the browser to, with our redirect and no domain asked', async () => {
    const r = await call(
      'POST',
      '/api/auth/sign-in/social',
      { origin: ORIGIN },
      { provider: 'google', callbackURL: '/digest' },
    );
    expect(r.status).toBe(200);
    const url = new URL(r.body.url);
    expect(url.host).toBe('accounts.google.com');
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`);
    expect(url.searchParams.has('hd')).toBe(false); // no domain is asked of Google: anyone with a verified Google address may sign in
  });

  it("refuses a sign-out asked for from another site, and the person stays signed in (our lock on the origin; Better Auth's own is relaxed under test)", async () => {
    const cookie = await cookieOf('ana@sentinel-team.org');
    expect((await call('POST', '/api/auth/sign-out', { cookie, origin: 'https://evil.test' }, {})).status).toBe(403);
    expect((await call('GET', '/me', { cookie })).status).toBe(200); // still signed in: nothing happened
  });

  it('signs out: the session is gone, and the same cookie is no longer a person', async () => {
    const cookie = await cookieOf('ana@sentinel-team.org');
    expect((await call('GET', '/me', { cookie })).status).toBe(200);
    expect((await call('POST', '/api/auth/sign-out', { cookie, origin: ORIGIN }, {})).status).toBe(200);
    expect((await call('GET', '/me', { cookie })).status).toBe(401);
  });
});

describe('who may change the accounts and lists, over HTTP', () => {
  const add = { usernames: 'Alice' };

  it('an administrator may, another person may not, and nobody may not', async () => {
    const analyst = await cookieOf('ana@sentinel-team.org', 'analyst');
    const boss = await cookieOf('boss@sentinel-team.org', 'admin');
    expect((await call('POST', '/twitter/accounts', { origin: ORIGIN }, add)).status).toBe(401);
    const refused = await call('POST', '/twitter/accounts', { cookie: analyst, origin: ORIGIN }, add);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain('administrator');
    const done = await call('POST', '/twitter/accounts', { cookie: boss, origin: ORIGIN }, add);
    expect(done.body).toEqual({ added: ['Alice'], existing: [], invalid: [] });
    expect((await call('GET', '/twitter/accounts', { cookie: analyst })).status).toBe(403); // the accounts are for administrators
    expect(
      (await call('GET', '/twitter/accounts', { cookie: boss })).body.accounts.map(
        (a: { username: string }) => a.username,
      ),
    ).toEqual(['Alice']);
  });

  it("even an administrator's cookie does not change anything from another site", async () => {
    const boss = await cookieOf('boss@sentinel-team.org', 'admin');
    const r = await call('POST', '/twitter/accounts', { cookie: boss, origin: 'https://evil.test' }, add);
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('this request does not come from our site');
    expect((await call('GET', '/twitter/accounts', { cookie: boss })).body.accounts).toEqual([]);
  });
});

describe('what each role reaches, over HTTP, with real sessions', () => {
  const status = async (cookie: string, path: string) => (await call('GET', path, { cookie })).status;

  it('a reader gets the Digest and not Browse, Ask or Settings; an analyst gets Browse and Ask and not Settings; a person who was promoted gets more at once', async () => {
    const reader = await cookieOf('r@sentinel-team.org');
    const analyst = await cookieOf('a@sentinel-team.org', 'analyst');
    expect(await status(reader, '/digests')).toBe(200);
    expect(await status(reader, '/items')).toBe(403);
    expect(await status(reader, '/twitter/asks')).toBe(403);
    expect(await status(analyst, '/items')).toBe(200);
    expect(await status(analyst, '/twitter/asks')).toBe(200);
    expect(await status(analyst, '/twitter/accounts')).toBe(403);
    expect(await status(analyst, '/users')).toBe(403);
    await sql`UPDATE auth_user SET role = 'analyst' WHERE email = 'r@sentinel-team.org'`;
    expect(await status(reader, '/items')).toBe(200); // the same cookie
  });

  it('a banned person is nobody at once, on every route', async () => {
    const cookie = await cookieOf('a@sentinel-team.org', 'analyst');
    expect(await status(cookie, '/items')).toBe(200);
    await sql`UPDATE auth_user SET banned = true WHERE email = 'a@sentinel-team.org'`;
    // A banned person is a stranger: nothing that needs a person, but what anyone may read (the Digest, the Map) stays open to them as to everyone.
    expect(await status(cookie, '/items')).toBe(401);
    expect(await status(cookie, '/me')).toBe(401);
    expect(await status(cookie, '/twitter/lists')).toBe(401);
    expect(await status(cookie, '/digests')).toBe(200);
    expect(await status(cookie, '/map')).toBe(200);
  });
});

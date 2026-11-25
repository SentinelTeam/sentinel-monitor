// The login of a terminal over HTTP, on a real database: the real Better Auth with its device-authorization and bearer plugins, mounted in the
// real app. A terminal asks for a code, a signed-in person approves it, the terminal gets a session and uses it as a bearer token.
import { toNodeHandler } from 'better-auth/node';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { signedToken } from '../../test/auth';
import { resetData } from '../../test/db';
import { createApp } from '../app';
import { mockSource } from '../mock/source';
import { createAuth } from './auth';
import { betterAuthenticate } from './better';
import { TUI_CLIENT_ID } from './tui-client';

const SECRET = 'a-secret-for-the-tests-only-0123456789abcdef';
const ORIGIN = 'http://localhost:3105';
const auth = createAuth({
  BETTER_AUTH_SECRET: SECRET,
  BETTER_AUTH_URL: ORIGIN,
  GOOGLE_CLIENT_ID: 'test-client-id',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
});
const GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
let ctx: Awaited<typeof auth.$context>;
beforeAll(async () => {
  ctx = await auth.$context;
  server = createApp(mockSource, {
    authenticate: betterAuthenticate(auth),
    authRoutes: toNodeHandler(auth),
    allowedOrigins: [ORIGIN],
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(resetData);

// A person signed in with a browser: their id and their cookie.
async function person(email: string, role?: string): Promise<{ id: string; cookie: string }> {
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

const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

// What the terminal does first: no cookie, no origin.
const askCode = (clientId = TUI_CLIENT_ID) => call('POST', '/api/auth/device/code', {}, { client_id: clientId });
const askToken = (deviceCode: string, clientId = TUI_CLIENT_ID) =>
  call('POST', '/api/auth/device/token', {}, { grant_type: GRANT, device_code: deviceCode, client_id: clientId });
// What the page of the site does for the person: from the browser, so with the cookie and the site's origin.
const browser = (cookie: string) => ({ cookie, origin: ORIGIN });
const openPage = (cookie: string, userCode: string) =>
  call('GET', `/api/auth/device?user_code=${userCode}`, browser(cookie));
const approve = (cookie: string, userCode: string) =>
  call('POST', '/api/auth/device/approve', browser(cookie), { userCode });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('the login of a terminal', () => {
  it('gives the terminal a session of the person who approved its code, with their role', async () => {
    const ana = await person('ana@sentinel-team.org', 'analyst');
    const code = await askCode();
    expect(code.status).toBe(200);
    expect(code.body.verification_uri).toBe(`${ORIGIN}/device`);
    expect(code.body.verification_uri_complete).toBe(`${ORIGIN}/device?user_code=${code.body.user_code}`);
    expect(code.body.interval).toBe(5);
    expect(code.body.expires_in).toBe(600);

    expect((await openPage(ana.cookie, code.body.user_code)).body).toMatchObject({
      status: 'pending',
      client_id: TUI_CLIENT_ID,
    });
    expect((await approve(ana.cookie, code.body.user_code)).body).toEqual({ success: true });

    const token = await askToken(code.body.device_code);
    expect(token.status).toBe(200);
    expect(token.body.token_type).toBe('Bearer');
    expect((await call('GET', '/me', bearer(token.body.access_token))).body).toEqual({
      email: 'ana@sentinel-team.org',
      name: 'ana@sentinel-team.org',
      role: 'analyst',
      admin: false,
    });
    // What an analyst may read and an administrator only may not, as with the cookie.
    expect((await call('GET', '/items?limit=1', bearer(token.body.access_token))).status).toBe(200);
    expect((await call('GET', '/users', bearer(token.body.access_token))).status).toBe(403);
    // The code is spent: it gives no second session.
    expect((await askToken(code.body.device_code)).status).toBe(400);
  });

  it('gives nothing until the code is approved, and nothing when it is denied', async () => {
    const ana = await person('ana@sentinel-team.org');
    const waiting = await askCode();
    const pending = await askToken(waiting.body.device_code);
    expect(pending.status).toBe(400);
    expect(pending.body.error).toBe('authorization_pending');

    const refused = await askCode();
    await openPage(ana.cookie, refused.body.user_code);
    expect(
      (await call('POST', '/api/auth/device/deny', browser(ana.cookie), { userCode: refused.body.user_code })).status,
    ).toBe(200);
    const denied = await askToken(refused.body.device_code);
    expect(denied.status).toBe(400);
    expect(denied.body.error).toBe('access_denied');
  });

  it('lets only a signed-in person approve, and only the one who opened the code', async () => {
    const ana = await person('ana@sentinel-team.org');
    const bea = await person('bea@sentinel-team.org');
    const code = await askCode();
    // Nobody signed in: the page says the code exists, and no more; approving is refused.
    expect((await call('GET', `/api/auth/device?user_code=${code.body.user_code}`)).body).toEqual({
      user_code: code.body.user_code,
      status: 'pending',
    });
    expect((await call('POST', '/api/auth/device/approve', {}, { userCode: code.body.user_code })).status).toBe(401);
    await openPage(ana.cookie, code.body.user_code);
    expect((await approve(bea.cookie, code.body.user_code)).status).toBe(403);
    expect((await askToken(code.body.device_code)).body.error).toBe('authorization_pending');
  });

  it('refuses an approval sent from another site, though it carries the cookie', async () => {
    const ana = await person('ana@sentinel-team.org');
    const code = await askCode();
    await openPage(ana.cookie, code.body.user_code);
    const forged = await call(
      'POST',
      '/api/auth/device/approve',
      { cookie: ana.cookie, origin: 'https://evil.example' },
      { userCode: code.body.user_code },
    );
    expect(forged.status).toBe(403);
    expect((await askToken(code.body.device_code)).body.error).toBe('authorization_pending');
  });

  it('gives a code to the terminal reader only, and a token to the program that asked for the code only', async () => {
    const other = await askCode('some-other-program');
    expect(other.status).toBe(400);
    expect(other.body.error).toBe('invalid_client');
    const ana = await person('ana@sentinel-team.org');
    const code = await askCode();
    await openPage(ana.cookie, code.body.user_code);
    await approve(ana.cookie, code.body.user_code);
    expect((await askToken(code.body.device_code, 'some-other-program')).status).toBe(400);
  });

  it('knows nobody behind a made-up token, and nobody behind the token of a person since banned', async () => {
    expect((await call('GET', '/me', bearer('not-a-token'))).status).toBe(401);
    const ana = await person('ana@sentinel-team.org');
    const code = await askCode();
    await openPage(ana.cookie, code.body.user_code);
    await approve(ana.cookie, code.body.user_code);
    const token = (await askToken(code.body.device_code)).body.access_token as string;
    expect((await call('GET', '/me', bearer(token))).status).toBe(200);
    await sql`UPDATE auth_user SET banned = true WHERE id = ${ana.id}`;
    expect((await call('GET', '/me', bearer(token))).status).toBe(401);
  });

  it('does not sign in a person who is banned, even with an approved code', async () => {
    const ana = await person('ana@sentinel-team.org');
    const code = await askCode();
    await openPage(ana.cookie, code.body.user_code);
    await approve(ana.cookie, code.body.user_code);
    await sql`UPDATE auth_user SET banned = true WHERE id = ${ana.id}`;
    const token = await askToken(code.body.device_code);
    expect(token.status).not.toBe(200);
    expect(token.body?.access_token).toBeUndefined();
  });
});

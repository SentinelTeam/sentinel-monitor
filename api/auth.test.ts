// The guard of the API (api/app.ts) over HTTP, with a login that is only a header (x-test-user: reader, analyst or admin; none is nobody):
// what is open, what needs a person, and the lock on changes made from a browser.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppOptions } from './app';
import type { Authenticate } from './auth/access';
import { MeResponse } from './contract';
import { mockSource } from './mock/source';

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  if (who === 'boom') throw new Error('the database is down');
  if (who === 'admin' || who === 'analyst' || who === 'reader')
    return { email: `${who}@example.org`, name: who, role: who };
  return null;
};

const servers: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
async function start(options: Partial<AppOptions> = {}): Promise<string> {
  const server = createApp(mockSource, { authenticate, ...options }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterAll(() => Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve)))));

const call = async (
  base: string,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let base = '';
beforeAll(async () => {
  base = await start({ authRoutes: (_req, res) => void res.json({ from: 'better-auth' }) });
});

describe('what is open', () => {
  it('the health check needs nobody', async () => {
    expect((await call(base, 'GET', '/health')).status).toBe(200);
  });

  it("Better Auth's own routes are reached without a person: that is how one signs in", async () => {
    expect(await call(base, 'GET', '/api/auth/get-session')).toEqual({ status: 200, body: { from: 'better-auth' } });
    expect(await call(base, 'POST', '/api/auth/sign-in/social', {}, {})).toEqual({
      status: 200,
      body: { from: 'better-auth' },
    });
  });
});

describe('what needs a person', () => {
  it.each(['/items', '/twitter/accounts', '/twitter/asks', '/users', '/me', '/nothing-here'])(
    'GET %s: nobody is refused with a 401',
    async (path) => {
      expect(await call(base, 'GET', path)).toEqual({ status: 401, body: { error: 'sign in first' } });
    },
  );

  it.each(['/digests', '/digests/latest', '/weekly-digests', '/reports/daily', '/stories/1'])(
    'GET %s: a stranger reads it, as a reader does',
    async (path) => {
      expect((await call(base, 'GET', path)).status).not.toBe(401);
      expect((await call(base, 'GET', path)).status).not.toBe(403);
    },
  );

  it('lets in a person who is signed in, and says who they are at /me', async () => {
    expect(MeResponse.parse((await call(base, 'GET', '/me', { 'x-test-user': 'reader' })).body)).toEqual({
      email: 'reader@example.org',
      name: 'reader',
      role: 'reader',
      admin: false,
    });
    expect(MeResponse.parse((await call(base, 'GET', '/me', { 'x-test-user': 'admin' })).body)).toMatchObject({
      role: 'admin',
      admin: true,
    });
    expect((await call(base, 'GET', '/items', { 'x-test-user': 'analyst' })).status).toBe(200);
  });

  it('does not say which routes exist to a person who is not signed in, and says 404 to one who is', async () => {
    expect((await call(base, 'GET', '/nothing-here')).status).toBe(401);
    expect((await call(base, 'GET', '/nothing-here', { 'x-test-user': 'analyst' })).status).toBe(404);
  });

  it('refuses a change nobody has opened, even to an administrator', async () => {
    const r = await call(base, 'POST', '/items', { 'x-test-user': 'admin' }, {});
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('not allowed');
  });

  it('is closed, not open, when the login itself fails (the database is down)', async () => {
    expect((await call(base, 'GET', '/items', { 'x-test-user': 'boom' })).status).toBe(500);
  });
});

describe('what each role reaches', () => {
  const reaches = async (who: string, path: string) => (await call(base, 'GET', path, { 'x-test-user': who })).status;

  it('a reader gets the Digest and the Weekly, and not the rest, with a message that says what is missing', async () => {
    expect(await reaches('reader', '/digests')).toBe(200);
    expect(await reaches('reader', '/weekly-digests')).toBe(200);
    expect(await reaches('reader', '/items')).toBe(403);
    expect((await call(base, 'GET', '/items', { 'x-test-user': 'reader' })).body.error).toBe(
      'this needs the analyst role',
    );
    expect(await reaches('reader', '/twitter/asks')).toBe(403);
    expect(await reaches('reader', '/twitter/lists')).toBe(403);
    expect(await reaches('reader', '/twitter/accounts')).toBe(403);
    expect(await reaches('reader', '/users')).toBe(403);
  });

  it('an analyst also gets Browse, Ask and the lists, and not Settings or the users', async () => {
    for (const p of ['/digests', '/items', '/twitter/asks', '/twitter/lists'])
      expect(await reaches('analyst', p)).toBe(200);
    expect(await reaches('analyst', '/twitter/accounts')).toBe(403);
    expect((await call(base, 'GET', '/twitter/accounts', { 'x-test-user': 'analyst' })).body.error).toBe(
      'only an administrator can do this',
    );
    expect(await reaches('analyst', '/users')).toBe(403);
  });

  it('an admin gets all of it', async () => {
    for (const p of ['/digests', '/items', '/twitter/asks', '/twitter/lists', '/twitter/accounts'])
      expect(await reaches('admin', p)).toBe(200);
  });
});

describe('changes made from a browser', () => {
  const ask = { filter: 'Is it about oil?', summary: 'What is said?', list: 'econ' };
  const who = { 'x-test-user': 'analyst' };

  it('must come from one of our own origins when origins are set', async () => {
    const b = await start({ allowedOrigins: ['https://monitor.example.org'] });
    const asked = (origin?: string) => call(b, 'POST', '/twitter/asks', { ...who, ...(origin && { origin }) }, ask);
    // (the asks store is the empty one here: it answers 400 "asks need the database"; what matters is that the lock lets the request through or not)
    expect((await asked('https://evil.test')).status).toBe(403);
    expect((await asked('https://evil.test')).body.error).toBe('this request does not come from our site');
    expect((await asked('https://monitor.example.org')).status).toBe(400);
    expect((await asked()).status).toBe(400); // no Origin: not a browser
  });

  it("covers Better Auth's routes too (a sign-out), without reaching them, but not the Google callback, which is a GET", async () => {
    const b = await start({
      allowedOrigins: ['https://monitor.example.org'],
      authRoutes: (_req, res) => void res.json({ from: 'better-auth' }),
    });
    expect((await call(b, 'POST', '/api/auth/sign-out', { origin: 'https://evil.test' }, {})).body).toEqual({
      error: 'this request does not come from our site',
    });
    expect((await call(b, 'POST', '/api/auth/sign-out', { origin: 'https://monitor.example.org' }, {})).body).toEqual({
      from: 'better-auth',
    });
    expect((await call(b, 'GET', '/api/auth/callback/google', { origin: 'https://accounts.google.com' })).body).toEqual(
      { from: 'better-auth' },
    );
  });

  it('does not stop a read from another origin: nothing changes', async () => {
    const b = await start({ allowedOrigins: ['https://monitor.example.org'] });
    expect((await call(b, 'GET', '/items', { ...who, origin: 'https://evil.test' })).status).toBe(200);
  });

  it('with no origins at all, no change from a browser is accepted', async () => {
    const b = await start({ allowedOrigins: [] });
    expect(
      (await call(b, 'POST', '/twitter/asks', { ...who, origin: 'https://monitor.example.org' }, ask)).status,
    ).toBe(403);
  });

  it('is not checked when the list is left out (a developer machine with the login off)', async () => {
    const b = await start({});
    expect((await call(b, 'POST', '/twitter/asks', { ...who, origin: 'http://localhost:3005' }, ask)).status).toBe(400);
  });
});

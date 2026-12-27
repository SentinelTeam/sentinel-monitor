import { expect, test } from 'vitest';
import { signIn, signOut, siteOf, type Io } from './login';
import { apiGet, apiRecord, whereFrom, whoAmI } from './views';

// A fake site: answers by path, in turn, and remembers what it was asked.
function fakeSite(answers: Record<string, { status: number; body: unknown }[]>) {
  const seen: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  const said: string[] = [];
  const opened: string[] = [];
  const slept: number[] = [];
  const doFetch = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    seen.push({
      url,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = answers[path]?.shift();
    if (!next) throw new Error(`unexpected request to ${path}`);
    return Response.json(next.body, { status: next.status });
  }) as unknown as typeof fetch;
  const io: Io = {
    fetch: doFetch,
    sleep: async (ms) => void slept.push(ms),
    say: (line) => void said.push(line),
    open: (url) => void opened.push(url),
  };
  return { io, seen, said, opened, slept };
}

const CODE = {
  status: 200,
  body: {
    device_code: 'the-device-code',
    user_code: 'ABCDEFGH',
    verification_uri_complete: 'https://evil.example/device?user_code=ABCDEFGH',
    interval: 5,
    expires_in: 600,
  },
};
const PENDING = { status: 400, body: { error: 'authorization_pending' } };
const TOKEN = { status: 200, body: { access_token: 'the-token', token_type: 'Bearer' } };
const ME = { status: 200, body: { email: 'ana@example.org', name: 'Ana', role: 'analyst', admin: false } };

test('the address of the site is tidied, and must be https unless it is this machine', () => {
  expect(siteOf('https://m.example.org/')).toBe('https://m.example.org');
  expect(siteOf('https://m.example.org/api')).toBe('https://m.example.org');
  expect(siteOf('m.example.org')).toBe('https://m.example.org');
  expect(siteOf('http://localhost:3005')).toBe('http://localhost:3005');
  expect(siteOf('http://127.0.0.1:3005/')).toBe('http://127.0.0.1:3005');
  expect(() => siteOf('http://m.example.org')).toThrow('must be https');
  expect(() => siteOf('ftp://m.example.org')).toThrow('must be https');
  expect(() => siteOf(undefined)).toThrow('Say which site');
  expect(() => siteOf('http://')).toThrow('is not an address');
});

test('signing in shows the code and the page of the site typed, waits for the approval, and comes back with the session and whose it is', async () => {
  const site = fakeSite({
    '/api/auth/device/code': [CODE],
    '/api/auth/device/token': [PENDING, PENDING, TOKEN],
    '/api/me': [ME],
  });
  const session = await signIn('https://m.example.org/', site.io);
  expect(session).toEqual({
    site: 'https://m.example.org',
    token: 'the-token',
    email: 'ana@example.org',
    role: 'analyst',
  });
  // The page is the typed site's, not the one the answer names.
  expect(site.opened).toEqual(['https://m.example.org/device?user_code=ABCDEFGH']);
  expect(site.said.join('\n')).toContain('https://m.example.org/device?user_code=ABCDEFGH');
  expect(site.said.join('\n')).toContain('ABCD-EFGH');
  expect(site.said.join('\n')).not.toContain('evil.example');
  expect(site.seen[0]).toMatchObject({ method: 'POST', body: { client_id: 'sentinel-tui' } });
  expect(site.seen[1]!.body).toEqual({
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: 'the-device-code',
    client_id: 'sentinel-tui',
  });
  expect(site.seen.at(-1)).toMatchObject({
    url: 'https://m.example.org/api/me',
    headers: { authorization: 'Bearer the-token' },
  });
  expect(site.slept).toEqual([5000, 5000, 5000]); // it waits before each ask, the first included
});

test('told to slow down, it leaves five seconds more between its asks', async () => {
  const site = fakeSite({
    '/api/auth/device/code': [CODE],
    '/api/auth/device/token': [{ status: 400, body: { error: 'slow_down' } }, PENDING, TOKEN],
    '/api/me': [ME],
  });
  await signIn('https://m.example.org', site.io);
  expect(site.slept).toEqual([5000, 10000, 10000]);
});

test('a refusal, a code that ran out, a site without the sign-in and a session the site does not know each say so', async () => {
  const refused = fakeSite({
    '/api/auth/device/code': [CODE],
    '/api/auth/device/token': [{ status: 400, body: { error: 'access_denied' } }],
  });
  await expect(signIn('https://m.example.org', refused.io)).rejects.toThrow('refused on the page');
  const late = fakeSite({
    '/api/auth/device/code': [CODE],
    '/api/auth/device/token': [{ status: 400, body: { error: 'expired_token' } }],
  });
  await expect(signIn('https://m.example.org', late.io)).rejects.toThrow('ran out');
  const none = fakeSite({ '/api/auth/device/code': [{ status: 404, body: { error: 'not found' } }] });
  await expect(signIn('https://m.example.org', none.io)).rejects.toThrow('gave no sign-in code (404)');
  const unknown = fakeSite({
    '/api/auth/device/code': [CODE],
    '/api/auth/device/token': [TOKEN],
    '/api/me': [{ status: 401, body: { error: 'sign in first' } }],
  });
  await expect(signIn('https://m.example.org', unknown.io)).rejects.toThrow('does not know the session (401');
});

test('signing out tells the site to end the session, and says whether it could', async () => {
  const site = fakeSite({ '/api/auth/sign-out': [{ status: 200, body: { success: true } }] });
  expect(await signOut({ site: 'https://m.example.org', token: 'the-token' }, site.io)).toBe(true);
  expect(site.seen[0]).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer the-token' } });
  const down = fakeSite({});
  expect(await signOut({ site: 'https://m.example.org', token: 'the-token' }, down.io)).toBe(false);
});

test('where the reader asks: SENTINEL_API when set, else the site signed in to, else this machine', () => {
  const login = { site: 'https://m.example.org', token: 'the-token' };
  expect(whereFrom({ SENTINEL_API: 'http://127.0.0.1:3199/', SENTINEL_COOKIE: 'c=1' }, login)).toEqual({
    base: 'http://127.0.0.1:3199',
    cookie: 'c=1',
  });
  expect(whereFrom({}, login)).toEqual({
    base: 'https://m.example.org/api',
    token: 'the-token',
    site: 'https://m.example.org',
  });
  expect(whereFrom({}, null)).toEqual({ base: 'http://127.0.0.1:3006', cookie: undefined });
});

test('a request carries the session of the terminal, and a 401 says how to sign in again', async () => {
  const site = fakeSite({
    '/api/digests': [
      { status: 200, body: { digests: [] } },
      { status: 401, body: { error: 'sign in first' } },
    ],
  });
  const get = apiGet(whereFrom({}, { site: 'https://m.example.org', token: 'the-token' }), site.io.fetch);
  expect(await get('/digests')).toEqual({ digests: [] });
  expect(site.seen[0]).toMatchObject({
    url: 'https://m.example.org/api/digests',
    headers: { authorization: 'Bearer the-token' },
  });
  await expect(get('/digests')).rejects.toThrow(
    '401: sign in first (the sign-in has run out or was ended: pnpm tui login https://m.example.org)',
  );
});

test('the terminal asks who it is signed in as, and takes a refusal or no answer as nobody', async () => {
  const site = fakeSite({
    '/api/me': [
      { status: 200, body: { email: 'ana@x.test', name: 'Ana', role: 'analyst', admin: false } },
      { status: 401, body: { error: 'sign in first' } },
    ],
  });
  const get = apiGet(whereFrom({}, { site: 'https://m.example.org', token: 'the-token' }), site.io.fetch);
  expect(await whoAmI(get)).toBe('ana@x.test');
  expect(await whoAmI(get)).toBeNull();
  expect(await whoAmI(get)).toBeNull(); // the site does not answer
});

test('what the person did is reported with the session of the terminal, and a report that fails says nothing', async () => {
  const site = fakeSite({ '/api/reader-actions': [{ status: 200, body: null }] });
  const record = apiRecord(whereFrom({}, { site: 'https://m.example.org', token: 'the-token' }), site.io.fetch);
  const mark = {
    action: 'mark' as const,
    target: 'day:2026-11-24:p1',
    headline: 'Point 1',
    desk: 'Military',
    items: [1],
  };
  record([mark]);
  record([]); // nothing to report: no request
  record([mark]); // the site does not answer: dropped
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(site.seen).toHaveLength(2);
  expect(site.seen[0]).toMatchObject({
    url: 'https://m.example.org/api/reader-actions',
    method: 'POST',
    headers: { authorization: 'Bearer the-token', 'content-type': 'application/json' },
    body: { client: 'tui', actions: [mark] },
  });
});

test('a long list of actions is reported in requests of 200', async () => {
  const ok = { status: 200, body: null };
  const site = fakeSite({ '/api/reader-actions': [ok, ok, ok] });
  const record = apiRecord(whereFrom({}, { site: 'https://m.example.org', token: 'the-token' }), site.io.fetch);
  record(
    Array.from({ length: 450 }, (_, i) => ({
      action: 'read' as const,
      target: `i${i + 1}`,
      headline: '',
      desk: '',
      items: [i + 1],
    })),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(site.seen.map((r) => (r.body as { actions: unknown[] }).actions.length)).toEqual([200, 200, 50]);
});

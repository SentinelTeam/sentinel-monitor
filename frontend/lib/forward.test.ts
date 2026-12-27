import { describe, expect, it } from 'vitest';
import { bearerOf, forward, upstream } from './forward';

const API = 'http://api:3006';

describe('upstream', () => {
  it("maps the browser's addresses to the API's", () => {
    expect(upstream(API, ['auth', 'sign-in', 'social'], '')).toBe('http://api:3006/api/auth/sign-in/social');
    expect(upstream(API, ['auth', 'callback', 'google'], '?code=1&state=2')).toBe(
      'http://api:3006/api/auth/callback/google?code=1&state=2',
    );
    expect(upstream(API, ['twitter', 'accounts', 'Al ice'], '')).toBe('http://api:3006/twitter/accounts/Al%20ice');
    expect(upstream(API, ['items'], '?kind=tweet&limit=2')).toBe('http://api:3006/items?kind=tweet&limit=2');
    expect(upstream(API, ['users', 'u1', 'ban'], '')).toBe('http://api:3006/users/u1/ban');
    expect(upstream(API, ['lookups'], '')).toBe('http://api:3006/lookups');
    expect(upstream(API, ['lookups', '4'], '')).toBe('http://api:3006/lookups/4');
    expect(upstream(API, ['research'], '')).toBe('http://api:3006/research');
    expect(upstream(API, ['reader-actions'], '')).toBe('http://api:3006/reader-actions');
    expect(upstream(API, ['research', '4'], '')).toBe('http://api:3006/research/4');
    expect(upstream(API, ['models'], '')).toBe('http://api:3006/models');
    expect(upstream(API, ['analysis-settings', 'models', 'triage'], '')).toBe(
      'http://api:3006/analysis-settings/models/triage',
    );
  });
  it('passes on what the terminal reader reads', () => {
    expect(upstream(API, ['digests', 'latest'], '')).toBe('http://api:3006/digests/latest');
    expect(upstream(API, ['weekly-digests', '2026-11-20'], '?topic=ai')).toBe(
      'http://api:3006/weekly-digests/2026-11-20?topic=ai',
    );
    expect(upstream(API, ['map', 'IRN'], '?days=7')).toBe('http://api:3006/map/IRN?days=7');
    expect(upstream(API, ['possibly-new'], '?days=7')).toBe('http://api:3006/possibly-new?days=7');
    expect(upstream(API, ['me'], '')).toBe('http://api:3006/me');
    expect(upstream(API, ['auth', 'device', 'code'], '')).toBe('http://api:3006/api/auth/device/code');
  });
  it('knows nothing else', () => {
    for (const p of [['reports'], ['possibly-new-chan'], ['country-leads'], ['health'], ['admin'], ['..', 'etc'], []])
      expect(upstream(API, p, '')).toBeNull();
  });
});

// A fake API that remembers what it was asked and answers with what the test gives it.
function fakeApi(answer: () => Response) {
  const seen: { url: string; init: RequestInit }[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  return { seen, doFetch };
}
const asked = (method: string, url: string, headers: Record<string, string> = {}, body?: string) =>
  new Request(url, { method, headers, body });

describe('forward', () => {
  it('passes on the bearer token of a terminal, and no other kind of authorization', async () => {
    expect(bearerOf('Bearer abc.DEF-123_~+/%3D=')).toBe('Bearer abc.DEF-123_~+/%3D=');
    for (const other of [
      null,
      '',
      'Basic dXNlcjpwYXNz',
      'bearer abc',
      'Bearer ',
      'Bearer a b',
      'Bearer a\nx-user: boss',
    ])
      expect(bearerOf(other)).toBeNull();
    const api = fakeApi(() => Response.json({ ok: 1 }));
    await forward(
      asked('GET', 'https://m.example.org/api/digests/latest', { authorization: 'Bearer the-token' }),
      ['digests', 'latest'],
      API,
      api.doFetch,
    );
    await forward(
      asked('GET', 'https://m.example.org/api/digests/latest', { authorization: 'Basic dXNlcjpwYXNz' }),
      ['digests', 'latest'],
      API,
      api.doFetch,
    );
    expect(api.seen.map((s) => s.init.headers)).toEqual([{ authorization: 'Bearer the-token' }, {}]);
  });

  it('passes on the cookie, the origin and the type of the body, and the body, and nothing else a person could add', async () => {
    const api = fakeApi(() => Response.json({ ok: 1 }));
    await forward(
      asked(
        'POST',
        'https://m.example.org/api/twitter/asks',
        {
          cookie: 'better-auth.session_token=abc',
          origin: 'https://m.example.org',
          'content-type': 'application/json',
          authorization: 'Basic c25lYWt5OnNuZWFreQ==',
          'x-user-email': 'boss@x',
          'x-test-user': 'admin',
        },
        '{"a":1}',
      ),
      ['twitter', 'asks'],
      API,
      api.doFetch,
    );
    expect(api.seen[0]!.url).toBe('http://api:3006/twitter/asks');
    expect(api.seen[0]!.init.headers).toEqual({
      cookie: 'better-auth.session_token=abc',
      origin: 'https://m.example.org',
      'content-type': 'application/json',
    });
    expect(new TextDecoder().decode(api.seen[0]!.init.body as ArrayBuffer)).toBe('{"a":1}');
  });

  it('does not follow a redirect: it hands it to the browser with every cookie that came with it', async () => {
    const answer = () => {
      const h = new Headers({ location: '/digest' });
      h.append('set-cookie', 'better-auth.session_token=aaa; Path=/; HttpOnly; SameSite=Lax');
      h.append('set-cookie', 'better-auth.session_data=bbb; Path=/; HttpOnly');
      return new Response(null, { status: 302, headers: h });
    };
    const api = fakeApi(answer);
    const res = await forward(
      asked('GET', 'https://m.example.org/api/auth/callback/google?code=1&state=2'),
      ['auth', 'callback', 'google'],
      API,
      api.doFetch,
    );
    expect(api.seen[0]!.init.redirect).toBe('manual');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/digest');
    expect(res.headers.getSetCookie()).toEqual([
      'better-auth.session_token=aaa; Path=/; HttpOnly; SameSite=Lax',
      'better-auth.session_data=bbb; Path=/; HttpOnly',
    ]);
  });

  it('returns the status and the body of the API as they are, a 401 included', async () => {
    const api = fakeApi(() => Response.json({ error: 'sign in first' }, { status: 401 }));
    const res = await forward(asked('GET', 'https://m.example.org/api/items'), ['items'], API, api.doFetch);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'sign in first' });
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('gives no body to an answer that cannot have one', async () => {
    const api = fakeApi(() => new Response(null, { status: 204 }));
    const res = await forward(
      asked('DELETE', 'https://m.example.org/api/twitter/asks/7'),
      ['twitter', 'asks', '7'],
      API,
      api.doFetch,
    );
    expect(res.status).toBe(204);
    expect(api.seen[0]!.init.body).toBeUndefined();
  });

  it('refuses a path it does not know without asking the API, and says 502 when the API cannot be reached', async () => {
    const api = fakeApi(() => Response.json({}));
    expect(
      (await forward(asked('GET', 'https://m.example.org/api/reports'), ['reports'], API, api.doFetch)).status,
    ).toBe(404);
    expect(api.seen).toEqual([]);
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const res = await forward(asked('GET', 'https://m.example.org/api/items'), ['items'], API, down);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('ECONNREFUSED');
  });
});

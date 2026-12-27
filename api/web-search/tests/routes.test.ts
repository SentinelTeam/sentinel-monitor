// GET /web-search over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { everyone } from '../../auth/access';
import { WebSearchResponse } from '../schemas';
import type { WebSearchStore } from '../store';

let asked: string[] = [];
const store = (over: Partial<WebSearchStore> = {}): WebSearchStore => ({
  available: () => true,
  search: async (q) => {
    asked.push(q);
    return [
      { title: 'Missiles hit Aden', url: 'https://www.reuters.com/world/a', description: 'What happened' },
      { title: 'Second', url: 'https://apnews.com/b', description: '' },
    ];
  },
  ...over,
});

const servers: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
async function start(options: Parameters<typeof createApp>[0]): Promise<string> {
  const server = createApp(options).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterAll(() => Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve)))));
beforeEach(() => {
  asked = [];
});

describe('GET /web-search', () => {
  it('answers the results of the store, each with its site', async () => {
    const base = await start({ authenticate: everyone, webSearch: store() });
    const res = await fetch(`${base}/web-search?q=${encodeURIComponent('  missiles hit Aden ')}`);
    expect(res.status).toBe(200);
    const body = WebSearchResponse.parse(await res.json());
    expect(asked).toEqual(['missiles hit Aden']);
    expect(body.query).toBe('missiles hit Aden');
    expect(body.results.map((r) => r.host)).toEqual(['reuters.com', 'apnews.com']);
    expect(body.results[0]).toMatchObject({ title: 'Missiles hit Aden', url: 'https://www.reuters.com/world/a' });
  });

  it('refuses a search without words, and one that is too long, without asking the store', async () => {
    const base = await start({ authenticate: everyone, webSearch: store() });
    expect((await fetch(`${base}/web-search`)).status).toBe(400);
    expect((await fetch(`${base}/web-search?q=%20`)).status).toBe(400);
    expect((await fetch(`${base}/web-search?q=${'a'.repeat(401)}`)).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it('says so when the server has no key, and when no store is given', async () => {
    const off = await start({ authenticate: everyone, webSearch: store({ available: () => false }) });
    const res = await fetch(`${off}/web-search?q=x`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toContain('BRAVE_KEY');
    expect(asked).toEqual([]);
    const none = await start({ authenticate: everyone });
    expect((await fetch(`${none}/web-search?q=x`)).status).toBe(503);
  });

  it('answers 502, without the reason, when the search service fails', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = await start({
      authenticate: everyone,
      webSearch: store({
        search: async () => {
          throw new Error('Brave 429: secret detail');
        },
      }),
    });
    const res = await fetch(`${base}/web-search?q=x`);
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain('secret detail');
    quiet.mockRestore();
  });

  it('is for analysts: a reader is refused and a stranger must sign in', async () => {
    const reader = await start({
      authenticate: async () => ({ email: 'r@example.org', name: 'R', role: 'reader' }),
      webSearch: store(),
    });
    expect((await fetch(`${reader}/web-search?q=x`)).status).toBe(403);
    const stranger = await start({ authenticate: async () => null, webSearch: store() });
    expect((await fetch(`${stranger}/web-search?q=x`)).status).toBe(401);
    expect(asked).toEqual([]);
  });
});

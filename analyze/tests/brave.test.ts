import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { braveSearch } from '../lib/brave';

describe('braveSearch', () => {
  beforeEach(() => {
    process.env.BRAVE_KEY = 'test-key';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BRAVE_KEY;
  });

  it('asks for the top results with the key, and returns title, address and description as plain text', async () => {
    const seen: { url: string; key: string | null }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, key: init.headers['x-subscription-token'] ?? null });
      return Response.json({
        web: {
          results: [
            {
              title: 'Missiles <strong>hit</strong> Aden &amp; port',
              url: 'https://www.reuters.com/a',
              description: 'It&#x27;s <b>news</b>',
            },
            { title: 'Not a web address', url: 'ftp://x.test/y', description: '' },
            { title: 'Second', url: 'https://b.test/x' },
          ],
        },
      });
    });
    const results = await braveSearch('missiles hit Aden', 5);
    expect(results).toEqual([
      { title: 'Missiles hit Aden & port', url: 'https://www.reuters.com/a', description: "It's news" },
      { title: 'Second', url: 'https://b.test/x', description: '' },
    ]);
    expect(seen[0]!.key).toBe('test-key');
    expect(new URL(seen[0]!.url).searchParams.get('q')).toBe('missiles hit Aden');
    expect(new URL(seen[0]!.url).searchParams.get('count')).toBe('5');
    expect(new URL(seen[0]!.url).searchParams.has('freshness')).toBe(false);
    await braveSearch('missiles hit Aden', 5, { freshness: 'pw' });
    expect(new URL(seen[1]!.url).searchParams.get('freshness')).toBe('pw');
  });

  it('gives no results for an answer with none, and throws on an error or a missing key', async () => {
    vi.stubGlobal('fetch', async () => Response.json({}));
    expect(await braveSearch('x')).toEqual([]);
    vi.stubGlobal('fetch', async () => new Response('rate limited', { status: 429 }));
    await expect(braveSearch('x')).rejects.toThrow('Brave 429');
    delete process.env.BRAVE_KEY;
    await expect(braveSearch('x')).rejects.toThrow('BRAVE_KEY is not set');
  });
});

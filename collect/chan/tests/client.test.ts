import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createClient } from '../client';
import { CHAN_CONFIG } from '../config';

const gThread = readFileSync(new URL('./threads/g-110033045.json', import.meta.url), 'utf8');
const newsArchive = readFileSync(new URL('./archive-news.json', import.meta.url), 'utf8');
const gCatalog = readFileSync(new URL('./catalog-g.json', import.meta.url), 'utf8');

// A fake 4chan: it answers the given responses in order (a function is a network error), and records what happened.
function setup(answers: (Response | Error)[]) {
  const events: string[] = [];
  const calls: { url: string; headers: Record<string, string>; signal: unknown }[] = [];
  const sleeps: number[] = [];
  const queue = [...answers];
  const client = createClient({
    limiter: { wait: async () => void events.push('wait') },
    sleep: async (ms) => void sleeps.push(ms),
    fetchImpl: (async (url: string, init: RequestInit) => {
      events.push('fetch');
      calls.push({ url, headers: init.headers as Record<string, string>, signal: init.signal });
      const next = queue.shift();
      if (!next) throw new Error('the fake 4chan ran out of answers');
      if (next instanceof Error) throw next;
      return next;
    }) as unknown as typeof fetch,
  });
  return { client, events, calls, sleeps };
}
const ok = (body: string, headers: Record<string, string> = {}) => new Response(body, { status: 200, headers });
// A 304 has no body, and the Response constructor refuses one.
const status = (code: number, headers: Record<string, string> = {}) => new Response(null, { status: code, headers });

describe('getThread', () => {
  it('reads a thread and returns only the five fields of each post', async () => {
    const { client, calls } = setup([ok(gThread)]);
    const result = await client.getThread('g', 110033045);
    expect(result.gone).toBe(false);
    if (result.gone) throw new Error('unreachable');
    expect(result.posts).toHaveLength(8);
    expect(
      result.posts.every((p) => Object.keys(p).every((k) => ['no', 'resto', 'time', 'sub', 'com'].includes(k))),
    ).toBe(true);
    expect(calls[0]!.url).toBe('https://a.4cdn.org/g/thread/110033045.json');
  });

  it('says gone on a 404, once, without trying again', async () => {
    const { client, calls, sleeps } = setup([status(404)]);
    expect(await client.getThread('g', 1)).toEqual({ gone: true });
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('throws at once on an error that is not worth trying again (403)', async () => {
    const { client, calls } = setup([status(403)]);
    await expect(client.getThread('g', 1)).rejects.toThrow('HTTP 403');
    expect(calls).toHaveLength(1);
  });

  it('throws when the answer is not a thread', async () => {
    const { client } = setup([ok('{"nope":1}')]);
    await expect(client.getThread('g', 1)).rejects.toThrow(/no posts array/);
  });
});

describe('retries', () => {
  it('tries again after a 429, waiting 5 s, and asks the limiter before each request', async () => {
    const { client, events, sleeps } = setup([status(429), ok(gThread)]);
    expect((await client.getThread('g', 110033045)).gone).toBe(false);
    expect(sleeps).toEqual([5000]);
    expect(events).toEqual(['wait', 'fetch', 'wait', 'fetch']);
  });

  it('waits the Retry-After of the server when it sends one', async () => {
    const { client, sleeps } = setup([status(429, { 'Retry-After': '12' }), ok(gThread)]);
    await client.getThread('g', 110033045);
    expect(sleeps).toEqual([12_000]);
  });

  it('gives up after three tries on a 503, waiting 5 s and then 10 s', async () => {
    const { client, calls, sleeps } = setup([status(503), status(503), status(503)]);
    await expect(client.getThread('g', 1)).rejects.toThrow('HTTP 503 after 3 tries');
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([5000, 10_000]);
  });

  it('tries again after a network error', async () => {
    const { client, calls } = setup([new Error('fetch failed'), ok(gThread)]);
    expect((await client.getThread('g', 110033045)).gone).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('says what failed when the network keeps failing', async () => {
    const { client } = setup([new Error('fetch failed'), new Error('fetch failed'), new Error('fetch failed')]);
    await expect(client.getThread('g', 1)).rejects.toThrow('fetch failed after 3 tries');
  });
});

describe('getArchive', () => {
  it('reads the ids and the Last-Modified of the answer', async () => {
    const { client, calls } = setup([ok(newsArchive, { 'Last-Modified': 'Thu, 15 Oct 2026 10:00:00 GMT' })]);
    const result = await client.getArchive('news');
    expect(result.notModified).toBe(false);
    if (result.notModified) throw new Error('unreachable');
    expect(result.ids).toHaveLength(45);
    expect(result.lastModified).toBe('Thu, 15 Oct 2026 10:00:00 GMT');
    expect(calls[0]!.url).toBe('https://a.4cdn.org/news/archive.json');
    expect(calls[0]!.headers['If-Modified-Since']).toBeUndefined();
  });

  it('sends If-Modified-Since when it has one, and a 304 means nothing changed', async () => {
    const { client, calls, sleeps } = setup([status(304)]);
    expect(await client.getArchive('news', 'Thu, 15 Oct 2026 10:00:00 GMT')).toEqual({ notModified: true });
    expect(calls[0]!.headers['If-Modified-Since']).toBe('Thu, 15 Oct 2026 10:00:00 GMT');
    expect(sleeps).toEqual([]);
  });

  it('throws on a 404: a board with no archive list', async () => {
    const { client } = setup([status(404)]);
    await expect(client.getArchive('nope')).rejects.toThrow(/not found/);
  });
});

describe('getCatalog', () => {
  it('reads the live threads and the Last-Modified of the answer', async () => {
    const { client, calls } = setup([ok(gCatalog, { 'Last-Modified': 'Wed, 14 Oct 2026 22:14:15 GMT' })]);
    const result = await client.getCatalog('g');
    expect(result.notModified).toBe(false);
    if (result.notModified) throw new Error('unreachable');
    expect(result.threads).toHaveLength(5);
    expect(result.lastModified).toBe('Wed, 14 Oct 2026 22:14:15 GMT');
    expect(calls[0]!.url).toBe('https://a.4cdn.org/g/catalog.json');
  });

  it('sends If-Modified-Since when it has one, and a 304 means nothing changed', async () => {
    const { client, calls } = setup([status(304)]);
    expect(await client.getCatalog('g', 'Wed, 14 Oct 2026 22:14:15 GMT')).toEqual({ notModified: true });
    expect(calls[0]!.headers['If-Modified-Since']).toBe('Wed, 14 Oct 2026 22:14:15 GMT');
  });

  it('throws on a 404', async () => {
    const { client } = setup([status(404)]);
    await expect(client.getCatalog('nope')).rejects.toThrow(/not found/);
  });
});

describe('every request', () => {
  it('sends the user agent, and has a timeout', async () => {
    const { client, calls } = setup([ok(gThread), ok(newsArchive)]);
    await client.getThread('g', 110033045);
    await client.getArchive('news');
    for (const c of calls) {
      expect(c.headers['User-Agent']).toBe(CHAN_CONFIG.userAgent);
      expect(c.signal).toBeInstanceOf(AbortSignal);
    }
  });
});

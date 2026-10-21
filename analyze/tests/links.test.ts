import { describe, expect, it } from 'vitest';
import { firstLink, followLink, isTwitterAddress, type Fetcher } from '../lib/links';

describe('firstLink', () => {
  it('takes the first address of a tweet, without the punctuation after it', () => {
    expect(firstLink('Missiles hit Aden https://reut.rs/3VLIx44.')).toBe('https://reut.rs/3VLIx44');
    expect(firstLink('(see https://wapo.st/3Uvc3e0), then https://b.test/x')).toBe('https://wapo.st/3Uvc3e0');
    expect(firstLink('Read: https://t.co/abc123?x=1')).toBe('https://t.co/abc123?x=1');
  });
  it('skips a page of Twitter itself (a quoted tweet) and takes the next address', () => {
    expect(firstLink('https://x.com/u/status/1 and https://bbc.com/a')).toBe('https://bbc.com/a');
    expect(firstLink('only https://twitter.com/u/status/1')).toBeNull();
  });
  it('is null when there is no address', () => {
    expect(firstLink('no link here')).toBeNull();
    expect(firstLink(null)).toBeNull();
  });
});

describe('isTwitterAddress', () => {
  it('knows Twitter, its shortener and its media', () => {
    for (const u of ['https://t.co/a', 'https://x.com/u', 'https://pic.twitter.com/a', 'https://pbs.twimg.com/a.jpg'])
      expect(isTwitterAddress(u)).toBe(true);
    expect(isTwitterAddress('https://reuters.com/a')).toBe(false);
  });
});

// A fake network: each address answers with a status and maybe a Location.
const net =
  (routes: Record<string, [number, string?]>): Fetcher =>
  async (url) => {
    const r = routes[url];
    if (!r) throw new Error(`no route for ${url}`);
    return { status: r[0], location: r[1] ?? null };
  };

describe('followLink', () => {
  it('follows a chain of redirects to the article', async () => {
    const get = net({
      'https://t.co/a': [301, 'https://bloom.bg/x'],
      'https://bloom.bg/x': [301, 'https://www.bloomberg.com/news/a?utm_source=twitter'],
      'https://www.bloomberg.com/news/a?utm_source=twitter': [200],
    });
    expect(await followLink('https://t.co/a', get)).toBe('https://www.bloomberg.com/news/a?utm_source=twitter');
  });
  it('resolves a relative Location against the address that sent it', async () => {
    const get = net({ 'https://a.test/s/1': [302, '/story/1'], 'https://a.test/story/1': [200] });
    expect(await followLink('https://a.test/s/1', get)).toBe('https://a.test/story/1');
  });
  it('keeps the address when the article refuses us after the redirect (401, 403, 404)', async () => {
    const get = net({ 'https://reut.rs/a': [301, 'https://www.reuters.com/a'], 'https://www.reuters.com/a': [401] });
    expect(await followLink('https://reut.rs/a', get)).toBe('https://www.reuters.com/a');
  });
  it('returns an address that does not redirect, and null for a dead short link', async () => {
    expect(await followLink('https://a.test/p', net({ 'https://a.test/p': [200] }))).toBe('https://a.test/p');
    expect(await followLink('https://a.test/p', net({ 'https://a.test/p': [404] }))).toBeNull();
  });
  it('gives up after too many hops, on an error, and on a private address', async () => {
    const loop = net({ 'https://a.test/1': [301, 'https://a.test/2'], 'https://a.test/2': [301, 'https://a.test/1'] });
    expect(await followLink('https://a.test/1', loop)).toBeNull();
    expect(await followLink('https://a.test/unknown', net({}))).toBeNull();
    expect(
      await followLink('https://a.test/s', net({ 'https://a.test/s': [301, 'http://169.254.169.254/latest'] })),
    ).toBeNull();
    expect(await followLink('http://localhost:3000/x', net({ 'http://localhost:3000/x': [200] }))).toBeNull();
  });
});

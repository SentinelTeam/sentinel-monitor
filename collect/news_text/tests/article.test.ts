import { describe, expect, it, vi } from 'vitest';
import { getArticleText, type Deps } from '../article';
import { isSkippedHost, withFrontend } from '../fetch';

const para =
  'The ministry said on Tuesday that the convoy had crossed the border at dawn and that talks would resume. ';
const articlePage = `<html><body><nav>Menu</nav><article><h1>Convoy</h1>${`<p>${para}</p>`.repeat(6)}</article></body></html>`;
const emptyPage = '<html><body><p>Hi</p></body></html>';
const longDump = 'Convoy crosses border\n\n' + para.repeat(6);

const deps = (over: Partial<Deps> = {}): Deps => ({
  fetchHtml: vi.fn(async () => articlePage),
  lynxDump: vi.fn(async () => longDump),
  ...over,
});

describe('withFrontend / isSkippedHost', () => {
  it('rewrites reuters.com and x.com, keeping the path', () => {
    expect(withFrontend('https://www.reuters.com/world/a-b/')).toBe('https://neuters.de/world/a-b/');
    expect(withFrontend('https://x.com/u/status/1')).toBe('https://nitter.net/u/status/1');
    expect(withFrontend('https://www.bbc.com/news/1')).toBe('https://www.bbc.com/news/1');
  });
  it('skips video and social hosts, subdomains included, but not x.com (read through nitter)', () => {
    expect(isSkippedHost('https://www.youtube.com/watch?v=1')).toBe(true);
    expect(isSkippedHost('https://m.facebook.com/p/1')).toBe(true);
    expect(isSkippedHost('https://youtu.be/abc')).toBe(true);
    expect(isSkippedHost('https://x.com/u/status/1')).toBe(false);
    expect(isSkippedHost('https://notfacebook.com/a')).toBe(false);
  });
});

describe('getArticleText', () => {
  it('uses Readability when it finds the article, and never starts lynx', async () => {
    const d = deps();
    const r = await getArticleText('https://example.com/a', d);
    expect('text' in r && r.text).toContain('convoy had crossed');
    expect(d.lynxDump).not.toHaveBeenCalled();
  });

  it('does not request a video or social page', async () => {
    const d = deps();
    expect(await getArticleText('https://www.youtube.com/watch?v=1', d)).toEqual({ why: 'video or social page' });
    expect(d.fetchHtml).not.toHaveBeenCalled();
    expect(d.lynxDump).not.toHaveBeenCalled();
  });

  it('requests reuters.com through its frontend', async () => {
    const d = deps();
    await getArticleText('https://www.reuters.com/world/a/', d);
    expect(d.fetchHtml).toHaveBeenCalledWith('https://neuters.de/world/a/');
  });

  it('falls back to lynx on the page it already has when Readability finds nothing', async () => {
    const d = deps({ fetchHtml: vi.fn(async () => emptyPage) });
    const r = await getArticleText('https://example.com/a', d);
    expect(r).toEqual({ text: longDump });
    expect(d.lynxDump).toHaveBeenCalledWith({ html: emptyPage });
  });

  it('falls back to lynx on the address when the download failed (403)', async () => {
    const d = deps({
      fetchHtml: vi.fn(async () => {
        throw new Error('HTTP 403');
      }),
    });
    const r = await getArticleText('https://example.com/a', d);
    expect(r).toEqual({ text: longDump });
    expect(d.lynxDump).toHaveBeenCalledWith({ url: 'https://example.com/a' });
  });

  it('fails with every reason when both readers fail', async () => {
    const d = deps({
      fetchHtml: vi.fn(async () => {
        throw new Error('HTTP 403');
      }),
      lynxDump: vi.fn(async () => 'Cookies'),
    });
    expect(await getArticleText('https://example.com/a', d)).toEqual({ why: 'HTTP 403; lynx: text too short' });
  });

  it('says so when lynx is not installed', async () => {
    const d = deps({
      fetchHtml: vi.fn(async () => emptyPage),
      lynxDump: vi.fn(async () => {
        throw new Error('lynx is not installed');
      }),
    });
    const r = await getArticleText('https://example.com/a', d);
    expect(r).toEqual({ why: 'article too short; lynx: lynx is not installed' });
  });
});

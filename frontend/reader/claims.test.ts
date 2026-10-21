import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Claims, type SourceItem } from './Claims';

const item = (over: Partial<SourceItem>): SourceItem => ({
  key: '1/1',
  kind: 'news_article',
  source: 'rss:bbc',
  title: 'Title A',
  url: 'https://bbc.com/a',
  discussionUrl: null,
  publishedAt: '2026-10-07T01:00:00.000Z',
  importance: 7,
  ...over,
});

describe('Claims', () => {
  const items = new Map([
    ['1/1', item({})],
    ['1/2', item({ key: '1/2', kind: 'tweet', source: '@acct', title: 'A tweet', url: 'https://x.com/a/1' })],
    ['1/3', item({ key: '1/3', kind: 'reddit_comment', source: 'r/worldnews', title: 'A comment', url: null })],
  ]);
  const html = renderToStaticMarkup(
    createElement(Claims, {
      items,
      claims: [
        { text: 'First.', sources: ['1/1', '1/2'] },
        { text: 'Second.', sources: ['1/3', '9/9'] },
        { text: 'Third.', sources: [] },
      ],
    }),
  );

  it('puts a numbered marker after each sentence for each source, counting on across sentences', () => {
    expect(html).toMatch(/First\.<a[^>]*>1<\/a><a[^>]*>2<\/a>/);
    expect(html).toMatch(/Second\.<span[^>]*>3<\/span>/);
  });
  it('links a marker straight to the source, in its kind colour, with the source named on hover', () => {
    expect(html).toContain('href="https://bbc.com/a"');
    expect(html).toContain('wk-cite kind-news');
    expect(html).toContain('wk-cite kind-tweet');
    expect(html).toContain('title="Title A · bbc (news)"');
  });
  it('shows a source with no link as a plain marker, skips an unknown key, and gives a sentence with no sources no marker', () => {
    expect(html).toContain('<span class="wk-cite kind-reddit_post"');
    expect(html).not.toContain('>4<');
    expect(html).toMatch(/Third\.\s*<\/span>$/);
  });
});

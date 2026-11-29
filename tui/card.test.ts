import { expect, test } from 'vitest';
import { cardHtml, cardOf, cardText, fitText, headlineSize, parseCardText, shownUrl, textBudget } from './card';
import type { Row } from './rows';

const row: Row = {
  id: 'i1',
  tag: 'news',
  color: 'green',
  score: 7,
  title: 'A <b>bold</b> claim & more',
  source: 'rss:reuters',
  date: '2026-11-24',
  url: 'https://www.reuters.com/world/a-claim/',
  discussionUrl: null,
  summary: 'What it said.',
  detail: [],
  section: 'Military',
};

test('a row without a point is its own card; with one, the point is', () => {
  expect(cardOf(row)).toEqual({
    headline: 'A <b>bold</b> claim & more',
    text: 'What it said.',
    sources: [{ label: 'rss:reuters', url: 'https://www.reuters.com/world/a-claim/' }],
  });
  expect(cardOf({ ...row, url: null, discussionUrl: 'https://reddit.com/r/x/1' }).sources[0]?.url).toBe(
    'https://reddit.com/r/x/1',
  );
  const card = { headline: 'H', text: 'T', sources: [] };
  expect(cardOf({ ...row, card })).toBe(card);
});

test('the page escapes the text, carries the marks of the brief, and sizes the headline by its length', () => {
  const html = cardHtml(cardOf(row));
  expect(html).toContain('A &lt;b&gt;bold&lt;/b&gt; claim &amp; more');
  expect(html).not.toContain('<b>bold</b>');
  expect(html).toContain('@XriskFYI');
  expect(html).toContain('blog.sentinel-team.org');
  expect(html).toContain('<li>rss:reuters<small>reuters.com/world/a-claim</small></li>');
  expect(html).toContain('Sentinel <span>Research</span>');
  expect(html).not.toMatch(/2026|digest|brief|Military/i); // no date, and no desk
  expect(html).toContain('font-size: 112px');
  // The faces travel in the page: nothing is fetched to draw it.
  expect(html).not.toContain('googleapis');
  expect(html.match(/@font-face \{ font-family: '([^']+)'/g)).toEqual([
    "@font-face { font-family: 'Bebas Neue'",
    "@font-face { font-family: 'Bebas Neue'",
    "@font-face { font-family: 'IBM Plex Sans'",
    "@font-face { font-family: 'IBM Plex Sans'",
    "@font-face { font-family: 'IBM Plex Mono'",
    "@font-face { font-family: 'IBM Plex Mono'",
  ]);
  expect(html).toContain('font-weight: 400 600; font-display: block; src: url(data:font/woff2;base64,d09GMg');
  expect(cardHtml({ ...cardOf(row), sources: [] })).not.toContain('class="sources"');
  expect(headlineSize('x'.repeat(80))).toBe(76);
  expect(headlineSize('x'.repeat(120))).toBe(64);
});

test('the text is cut at a sentence when one falls late enough, else at a word', () => {
  expect(fitText('Short.', 100)).toBe('Short.');
  expect(fitText('One sentence here. Another one that goes on. And a third that is too long for the room.', 60)).toBe(
    'One sentence here. Another one that goes on.',
  );
  expect(fitText('word '.repeat(40), 52)).toBe('word word word word word word word word word word…');
  expect(fitText('a  b\n\nc', 10)).toBe('a b c');
});

test('a longer headline, or more sources, leaves fewer lines for the text; never fewer than four', () => {
  const short = textBudget('Strikes on the capital', 112, 3);
  const long = textBudget('x'.repeat(120), 64, 3);
  expect(short.lines).toBeGreaterThan(long.lines);
  expect(textBudget('Strikes', 112, 0).lines).toBeGreaterThan(short.lines);
  expect(textBudget('x'.repeat(400), 64, 3).lines).toBe(4);
  expect(short.chars).toBe(short.lines * 60);
});

test('an address is shown without its scheme, www or closing slash', () => {
  expect(shownUrl('https://www.reuters.com/world/')).toBe('reuters.com/world');
  expect(shownUrl('http://x.com/a/status/1')).toBe('x.com/a/status/1');
  expect(shownUrl('reddit.com/r/x')).toBe('reddit.com/r/x');
});

test('the text of a card reads back as the card, edited or not; the headline is its first paragraph', () => {
  const card = {
    headline: 'Palau-flagged, Chinese-owned  vessel\nboarded',
    text: 'First paragraph.\n\nSecond one.',
    sources: [
      { label: 'Reuters · news', url: 'https://reuters.com/a' },
      { label: '@osint · twitter', url: null },
    ],
  };
  const text = cardText(card);
  expect(text).toBe(
    'Palau-flagged, Chinese-owned vessel boarded\n\nFirst paragraph.\n\nSecond one.\n\nSources:\n- Reuters · news | https://reuters.com/a\n- @osint · twitter\n',
  );
  expect(parseCardText(text)).toEqual({ ...card, headline: 'Palau-flagged, Chinese-owned vessel boarded' });
  // Edited: a longer headline over two lines, a source added without a bullet, one taken away, and spare blank lines.
  expect(
    parseCardText(
      '\nA headline that goes on\nover two lines\n\n\nThe text.\n\nSOURCES:\n\nAP · news | https://apnews.com/b\n* Bare\n',
    ),
  ).toEqual({
    headline: 'A headline that goes on over two lines',
    text: 'The text.',
    sources: [
      { label: 'AP · news', url: 'https://apnews.com/b' },
      { label: 'Bare', url: null },
    ],
  });
  expect(parseCardText('Only a headline')).toEqual({ headline: 'Only a headline', text: '', sources: [] });
  expect(parseCardText(cardText({ headline: 'H', text: 'T', sources: [] }))).toEqual({
    headline: 'H',
    text: 'T',
    sources: [],
  });
  expect(() => parseCardText('\n\nSources:\n- x\n')).toThrow('needs a headline');
});

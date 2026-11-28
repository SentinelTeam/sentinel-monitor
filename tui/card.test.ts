import { expect, test } from 'vitest';
import { cardHtml, cardOf, fitText, headlineSize, textBudget } from './card';
import type { Row } from './rows';

const row: Row = {
  id: 'i1',
  tag: 'news',
  color: 'green',
  score: 7,
  title: 'A <b>bold</b> claim & more',
  source: 'rss:reuters',
  date: '2026-11-24',
  url: null,
  discussionUrl: null,
  summary: 'What it said.',
  detail: [],
  section: 'Military',
};

test('a row without a point is its own card; with one, the point is', () => {
  expect(cardOf(row)).toEqual({
    kicker: 'Military',
    headline: 'A <b>bold</b> claim & more',
    text: 'What it said.',
    sources: ['rss:reuters'],
  });
  const card = { kicker: 'K', headline: 'H', text: 'T', sources: [] };
  expect(cardOf({ ...row, card })).toBe(card);
});

test('the page escapes the text, carries the marks of the brief, and sizes the headline by its length', () => {
  const html = cardHtml(cardOf(row));
  expect(html).toContain('A &lt;b&gt;bold&lt;/b&gt; claim &amp; more');
  expect(html).not.toContain('<b>bold</b>');
  expect(html).toContain('@XriskFYI');
  expect(html).toContain('blog.sentinel-team.org');
  expect(html).toContain('<li>rss:reuters</li>');
  expect(html).not.toMatch(/2026|digest|brief/i);
  expect(cardHtml({ ...cardOf(row), kicker: '' })).not.toContain('class="kicker"');
  expect(html).toContain('font-size: 112px');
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

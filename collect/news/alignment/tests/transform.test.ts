import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGES } from '../config';
import { isRecent, parsePage, toArticle } from '../transform';

// The five pages as downloaded on 2026-12-16: of OpenAI's, only the script that holds the list; of Anthropic's, the <body> or the table.
const now = new Date('2026-12-16T12:00:00Z');
const read = (name: string) => readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8');
const load = (i: number, name: string, at = now) => ({ page: PAGES[i]!, posts: parsePage(PAGES[i]!, read(name), at) });

describe('OpenAI pages', () => {
  const reports = load(0, 'openai-reports');
  const posts = load(1, 'openai-posts');

  it('lists every report, with the date it was posted and not the date of the incident', () => {
    expect(reports.posts).toHaveLength(31);
    const row = toArticle(reports.page, reports.posts[1]!, now);
    expect(row).toMatchObject({
      origin: 'openai-alignment',
      externalId:
        'safety-alignment/misalignment-reports/attempting-to-create-a-persistent-command-server-on-a-third-partys-machine',
      title: 'Attempting to create a persistent command server on a third party’s machine',
      feedTags: ['openai', 'ai', 'lab', 'misalignment-report'],
    });
    expect(row.body).toMatch(/^After retrieving the requested trade figures/);
    expect(row.publishedAt.toISOString()).toBe('2026-12-09T00:00:00.000Z'); // the incident was on 16 June
  });

  it('gives each report its own id, also the notices that share one page', () => {
    expect(new Set(reports.posts.map((p) => toArticle(reports.page, p, now).externalId)).size).toBe(31);
  });

  it('leaves out the posts that are in OpenAI’s news feed', () => {
    expect(posts.posts[0]!.url).toBe('https://openai.com/safety-alignment/update-aware-reasoning/');
    expect(posts.posts.some((p) => p.url.includes('/index/'))).toBe(false);
  });
});

describe('Anthropic pages', () => {
  const reports = load(2, 'anthropic-reports');
  const articles = load(3, 'anthropic-articles');

  it('reads a report and the day on its card', () => {
    expect(reports.posts).toHaveLength(1);
    expect(toArticle(reports.page, reports.posts[0]!, now)).toMatchObject({
      origin: 'anthropic-alignment',
      externalId: 'reports/active-concealment-of-information',
      url: 'https://alignment.anthropic.com/reports/active-concealment-of-information/',
      title: 'Active concealment of information',
      publishedAt: new Date('2026-12-15T00:00:00Z'),
    });
  });

  it('dates an article of this month now, and one of an earlier month at its end', () => {
    const published = (slug: string) => articles.posts.find((p) => p.url.includes(slug))!.published;
    expect(published('hhh-robots')).toEqual(now);
    expect(published('worse-together').toISOString()).toBe('2026-11-30T23:59:59.000Z');
  });

  it('leaves out links to other sites', () => {
    expect(articles.posts.every((p) => p.url.startsWith('https://alignment.anthropic.com/'))).toBe(true);
  });
});

describe('Anthropic system cards', () => {
  const cards = load(4, 'anthropic-cards');

  it('reads the table, and tells the text service not to fetch the PDF', () => {
    expect(cards.posts).toHaveLength(23);
    expect(toArticle(cards.page, cards.posts[0]!, now)).toMatchObject({
      externalId: 'claude-fable-5-2-mythos-5-2-system-card',
      url: 'https://www.anthropic.com/claude-fable-5-2-mythos-5-2-system-card',
      title: 'Claude Fable 5.2 and Mythos 5.2 System Card',
      publishedAt: new Date('2026-11-30T23:59:59Z'),
      textStatus: 'kept',
      feedTags: ['anthropic', 'ai', 'lab', 'system-card'],
    });
  });
});

it('keeps the posts of the last 14 days', () => {
  const recent = (i: number, name: string) => load(i, name).posts.filter((p) => isRecent(p, now)).length;
  expect(recent(0, 'openai-reports')).toBe(2);
  expect(recent(1, 'openai-posts')).toBe(1);
  expect(recent(2, 'anthropic-reports')).toBe(1);
  expect(recent(3, 'anthropic-articles')).toBe(2);
});

it('finds nothing in a page that is not a list', () => {
  for (const page of PAGES) expect(parsePage(page, '<html><body>blocked</body></html>', now)).toEqual([]);
});

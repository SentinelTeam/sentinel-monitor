import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGES } from '../config';
import { isRecent, parsePage, toArticle } from '../transform';

// The pages as downloaded on 2026-12-16: of OpenAI's, only the script that holds the list; of Anthropic's, the <body> or the table; of the evaluators', the first three cards.
const now = new Date('2026-12-16T12:00:00Z');
const read = (name: Name) => readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8');
const URLS = {
  'openai-reports': 'https://openai.com/safety-alignment/misalignment-reports/',
  'openai-posts': 'https://openai.com/safety-alignment/',
  'anthropic-reports': 'https://alignment.anthropic.com/reports/',
  'anthropic-articles': 'https://alignment.anthropic.com/',
  'anthropic-cards': 'https://www.anthropic.com/system-cards',
  'aisi-blog': 'https://www.aisi.gov.uk/blog',
  'aisi-research': 'https://www.aisi.gov.uk/research',
  'apollo-blog': 'https://www.apolloresearch.ai/blog',
  'apollo-research': 'https://www.apolloresearch.ai/research',
  transluce: 'https://transluce.org/research',
  irregular: 'https://www.irregular.com/research',
};
type Name = keyof typeof URLS;
const pageOf = (name: Name) => {
  const page = PAGES.find((p) => p.url === URLS[name]);
  if (!page) throw new Error(`${URLS[name]} is not in PAGES`);
  return page;
};
const load = (name: Name) => ({ page: pageOf(name), posts: parsePage(pageOf(name), read(name), now) });

describe('OpenAI pages', () => {
  const reports = load('openai-reports');
  const posts = load('openai-posts');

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
  const reports = load('anthropic-reports');
  const articles = load('anthropic-articles');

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
  const cards = load('anthropic-cards');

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

describe('evaluators’ pages', () => {
  it.each<[Name, string, string]>([
    ['aisi-blog', 'blog/towards-safer-frontier-ai-development-our-first-technical-best-practices', '2026-12-10'],
    ['aisi-research', 'research/evidence-trends-in-ai-monitorability', '2026-12-02'],
    ['apollo-blog', 'blog/scheming-assessments', '2026-12-09'],
    ['apollo-research', 'science/rare-events-may-dominate-misalignment-risk', '2026-12-08'],
    ['transluce', 'eu-ai-office-harmful-manipulation', '2026-12-09'],
    ['irregular', 'research/frontier-ai-security-cannot-trail-capability', '2026-12-15'],
  ])('reads %s', (name, externalId, day) => {
    const { page, posts } = load(name);
    expect(posts).toHaveLength(3);
    const row = toArticle(page, posts[0]!, now);
    expect(row).toMatchObject({ externalId, publishedAt: new Date(`${day}T00:00:00Z`) });
    expect(row.url).toBe(new URL(externalId, page.url.replace(/[^/]*$/, '')).href);
    expect(row.title).not.toBe('');
  });

  it('reads the description, when there is one', () => {
    expect(load('aisi-blog').posts[0]!.description).toMatch(/^Our first version of technical best practices/);
    expect(load('aisi-research').posts[0]!.description).toBeNull();
    expect(load('apollo-blog').posts[0]!.description).toMatch(/^Our program for embedded evaluations/);
    expect(load('irregular').posts[0]!.description).toMatch(/^Irregular raises/);
  });

  it('dates a post with only a month like Anthropic’s', () => {
    const html = '<article><p class="text-meta">Essay, September 2026</p><h3><a href="/x">X</a></h3></article>';
    expect(parsePage(pageOf('transluce'), html, now)[0]!.published.toISOString()).toBe('2026-09-30T23:59:59.000Z');
  });
});

it('keeps the posts of the last 14 days', () => {
  const recent = (name: Name) => load(name).posts.filter((p) => isRecent(p, now)).length;
  expect(recent('openai-reports')).toBe(2);
  expect(recent('openai-posts')).toBe(1);
  expect(recent('anthropic-reports')).toBe(1);
  expect(recent('anthropic-articles')).toBe(2);
});

it('finds nothing in a page that is not a list', () => {
  for (const page of PAGES) expect(parsePage(page, '<html><body>blocked</body></html>', now)).toEqual([]);
});

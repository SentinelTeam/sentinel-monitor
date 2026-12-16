// What OpenAI and Anthropic publish about alignment: reports of misaligned behavior in their own models, and research posts.
// None of it is in OpenAI's news feed (rss/) or in anthropic.com's sitemap (anthropic/), and the pages have no feed that is kept
// up: alignment.openai.com/rss.xml has no misalignment reports and lags behind the page (checked 2026-12-16).
import type { Page } from './types';

export const PAGES: Page[] = [
  {
    url: 'https://openai.com/safety-alignment/misalignment-reports/',
    origin: 'openai-alignment',
    format: 'openai',
    tags: ['openai', 'ai', 'lab', 'misalignment-report'],
  },
  {
    url: 'https://openai.com/safety-alignment/',
    origin: 'openai-alignment',
    format: 'openai',
    tags: ['openai', 'ai', 'lab', 'research'],
  },
  {
    url: 'https://alignment.anthropic.com/reports/',
    origin: 'anthropic-alignment',
    format: 'anthropic',
    tags: ['anthropic', 'ai', 'lab', 'misalignment-report'],
  },
  {
    url: 'https://alignment.anthropic.com/',
    origin: 'anthropic-alignment',
    format: 'anthropic',
    tags: ['anthropic', 'ai', 'lab', 'research'],
  },
];

export const ALIGNMENT_CONFIG = {
  // Minutes between runs, and the wait after a run in which a page failed.
  pollMinutes: 3 * 60,
  retryMinutes: 30,

  // A post is stored when it was published within this many days. This is also the backfill of a first run.
  publishedWithinDays: 14,

  userAgent: 'sentinel-monitor/1.0 (news collector)',
};

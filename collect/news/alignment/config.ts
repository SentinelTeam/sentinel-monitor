// What OpenAI and Anthropic publish about alignment: reports of misaligned behavior in their own models, research posts, and
// Anthropic's system cards. Also what independent evaluators of AI models publish.
// None of the labs' posts are in OpenAI's news feed (rss/) or in anthropic.com's sitemap (anthropic/), and the pages have no feed that is kept
// up: alignment.openai.com/rss.xml has no misalignment reports and lags behind the page (checked 2026-12-16).
import type { CardSelectors, Page } from './types';

const AISI_CARDS: CardSelectors = {
  card: '.work-card-wrapper',
  title: '[fs-list-field="title"]',
  date: '[fs-list-field="date"]',
  description: '[fs-list-field="description"]',
};
const APOLLO_CARDS: CardSelectors = {
  card: '.fidings_card', // their spelling
  title: '[fs-cmsfilter-field="name"]',
  date: '.research_row-left p',
  description: '[fs-cmsfilter-field="summary"]',
};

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
  // OpenAI's system cards have a feed, which rss/ reads.
  {
    url: 'https://www.anthropic.com/system-cards',
    origin: 'anthropic-alignment',
    format: 'anthropic-cards',
    tags: ['anthropic', 'ai', 'lab', 'system-card'],
  },

  // Evaluators whose sites have no feed (METR has one, in rss/).
  {
    url: 'https://www.aisi.gov.uk/blog',
    origin: 'aisi',
    format: 'cards',
    cards: AISI_CARDS,
    tags: ['ai', 'research', 'uk-gov'],
  },
  {
    url: 'https://www.aisi.gov.uk/research',
    origin: 'aisi',
    format: 'cards',
    cards: AISI_CARDS,
    tags: ['ai', 'research', 'uk-gov'],
  },
  {
    url: 'https://www.apolloresearch.ai/blog',
    origin: 'apollo-research',
    format: 'cards',
    cards: APOLLO_CARDS,
    tags: ['ai', 'research'],
  },
  {
    url: 'https://www.apolloresearch.ai/research',
    origin: 'apollo-research',
    format: 'cards',
    cards: APOLLO_CARDS,
    tags: ['ai', 'research'],
  },
  {
    url: 'https://transluce.org/research',
    origin: 'transluce',
    format: 'cards',
    cards: { card: 'article', title: 'h3', date: '.text-meta', description: '.text-body' },
    tags: ['ai', 'research'],
  },
  {
    url: 'https://www.irregular.com/research',
    origin: 'irregular',
    format: 'cards',
    cards: { card: '[data-framer-name="Article Item Container"]', title: 'h2', date: 'time', description: 'a p' },
    tags: ['ai', 'research', 'cyber'],
  },
];

export const ALIGNMENT_CONFIG = {
  // Minutes between runs, and the wait before the pages that failed are read again.
  pollMinutes: 3 * 60,
  retryMinutes: 30,

  // A post is stored when it was published within this many days. This is also the backfill of a first run.
  publishedWithinDays: 14,

  userAgent: 'sentinel-monitor/1.0 (news collector)',
};

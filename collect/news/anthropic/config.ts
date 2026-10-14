// Anthropic's own publications: news, research and engineering posts, found through the site's sitemap.
// The site has no RSS feed (rsshub's copy of one, used by usul and eye-of-sauron, answers 403 since 2026-10-03).
// The sitemap lists every page with the date it was last modified; the page itself says when it was published.

export const ANTHROPIC_CONFIG = {
  sitemapUrl: 'https://www.anthropic.com/sitemap.xml',

  // The parts of the site that publish posts: anthropic.com/<section>/<slug>. Other sections are not read: /legal (policies),
  // /events, /claude and /product (product pages), and so on.
  sections: ['news', 'research', 'engineering'],

  // Minutes between runs, and the wait after a failed run. The three sections together publish about 1-2 posts a day.
  pollMinutes: 3 * 60,
  retryMinutes: 30,

  // A page is looked at when the sitemap says it was modified within this many days (a post is "modified" when it is
  // published, and again whenever it is edited: the enzyme post of 23 Sept was last modified on 13 Oct).
  modifiedWithinDays: 14,
  // And it is stored when it was published within this many days. This is also the backfill of a first run.
  publishedWithinDays: 14,

  // A pause between page requests, in milliseconds.
  delayBetweenPagesMs: 2_000,

  // The site accepts a plain name, and robots.txt allows everything (checked 2026-10-14).
  userAgent: 'sentinel-monitor/1.0 (news collector)',
};

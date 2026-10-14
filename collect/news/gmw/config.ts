// GMW military news: the front page of mil.gmw.cn, the military section of Guangming Daily (光明日报, a Chinese state-run newspaper).
// Ported from usul (fetch/src/gmw), which scraped the front page every 12 hours, followed each article link and kept the
// last 2 days. Here the collector only reads the front page: the article text service fetches each article's page.

export const GMW_CONFIG = {
  frontPageUrl: 'https://mil.gmw.cn/',

  // Minutes between runs, and the wait after a failed run. The front page lists about 10-15 new articles a day.
  pollMinutes: 6 * 60,
  retryMinutes: 30,

  // Articles dated further back than this are skipped: the front page also links older ones (Sept 2026 in a Oct 14 copy).
  maxAgeDays: 3,

  // GMW's dates are Beijing dates.
  utcOffset: '+08:00',

  // A browser's: the site answers a bot name less reliably.
  userAgent:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
};

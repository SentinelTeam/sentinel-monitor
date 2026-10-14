// 4chan: the threads that its boards archive, read once each through 4chan's public JSON API (no key needed).
// Rules of the API: https://github.com/4chan/4chan-API (one request per second, and send If-Modified-Since where it works).

export const CHAN_CONFIG = {
  apiBase: 'https://a.4cdn.org',
  siteBase: 'https://boards.4chan.org',

  // The boards to read: technology, finance, history, weapons, international, news and science. dredge4us's six
  // (g, biz, his, k, int, news) and /sci/. About 41,000 posts a day in all (measured on 2026-10-15 from the post numbers).
  boards: ['g', 'biz', 'his', 'k', 'int', 'news', 'sci'],

  // 4chan allows one request a second, for the whole API and not per board. A little more than that, so that the clock
  // of this machine and the network cannot make two requests land closer than a second.
  minGapMs: 1_100,

  timeoutMs: 30_000,
  // A 429 or a 5xx is tried again this many times in all, waiting `backoffMs`, then twice that, and so on (or the
  // Retry-After the server sends). dredge4us had no timeout, no backoff and no user agent on 4chan requests.
  maxAttempts: 3,
  backoffMs: 5_000,

  userAgent: 'sentinel-monitor/1.0 (news collector)',
};

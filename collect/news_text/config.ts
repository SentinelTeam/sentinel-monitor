// Article text service: settings in one place.

export const TEXT_CONFIG = {
  // Seconds between looks at the table when nothing is waiting. While rows are waiting it goes straight on.
  pollSeconds: 30,
  batchSize: 40,
  // Pages fetched at the same time. Each is a different site most of the time; raise with care.
  concurrency: 8,

  // A body at least this long (characters) is already an article: the row is kept as it is. Feed snippets are shorter.
  keepIfBodyAtLeast: 1500,
  // Readability output shorter than this is not an article, and lynx is tried (eye-of-sauron uses 200 too).
  readabilityMinChars: 200,
  // The final text, from either source, must reach this or the row is marked failed. eye-of-sauron accepts 50 characters
  // of lynx output, which is usually a menu or a cookie banner; triage does better on the snippet than on that.
  minTextChars: 400,
  // Longer text is cut here. The analysis clips what it reads anyway (analyze/config.ts).
  maxTextChars: 20_000,

  requestTimeoutMs: 15_000,
  maxPageBytes: 3_000_000,
  lynxTimeoutMs: 25_000,
  // A browser's, as eye-of-sauron sends for its title requests. A bot name is blocked (403) by far more sites.
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',

  // Open-source frontends that serve the same article without the blocking (eye-of-sauron's ReplaceWithOSFrontend).
  frontends: { 'www.reuters.com': 'neuters.de', 'x.com': 'nitter.net' } as Record<string, string>,
  // Pages that are a video or a social post, never an article: not requested, the row keeps its snippet.
  // (Not in eye-of-sauron, which sends them to lynx; on 2026-10-08 they were 7 of 11 failures we looked at.)
  skipHosts: [
    'youtube.com',
    'youtu.be',
    'facebook.com',
    'instagram.com',
    'tiktok.com',
    'dailymotion.com',
    'twitter.com',
    'vimeo.com',
  ],

  // GDELT's date is when GDELT crawled the page, so an old article can look new (2026-10-21: a February story dated 10 Oct).
  // For these origins the date the page gives replaces published_at, but only to make it older.
  pageDate: {
    origins: ['gdelt'],
    // The page must be at least this much older than the stored date: a few hours either way is a time zone, not an old story.
    minGapDays: 1,
    // A date before this is a broken tag (the epoch, 0001-01-01), not an article.
    earliest: '2000-01-01',
  },
};

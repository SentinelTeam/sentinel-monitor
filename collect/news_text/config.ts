// Article text service: settings in one place.

export const TEXT_CONFIG = {
  // Seconds between looks at the table when nothing is waiting. While rows are waiting it goes straight on.
  pollSeconds: 30,
  batchSize: 40,
  // Pages fetched at the same time. Each is a different site most of the time; raise with care.
  concurrency: 8,

  // A body at least this long (characters) is already an article: the row is kept as it is. Feed snippets are shorter.
  keepIfBodyAtLeast: 1500,
  // Extracted text shorter than this is a cookie wall, an error page or a paywall stub: the row is marked failed.
  minTextChars: 400,
  // Longer text is cut here. The analysis clips what it reads anyway (analyze/config.ts).
  maxTextChars: 20_000,

  requestTimeoutMs: 15_000,
  maxPageBytes: 3_000_000,
  userAgent: 'Mozilla/5.0 (compatible; SentinelMonitor/1.0; +news text reader)',
};

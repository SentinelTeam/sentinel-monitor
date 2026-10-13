// Wikipedia current events: the day pages of Portal:Current_events, read through the MediaWiki API (no key needed).
// Ported from usul (fetch/src/wikipedia), which read them through the to-rss.xyz proxy every 12 hours.
// One day page is a list of the events editors thought notable that day, grouped by topic, each with its news sources.

export const WIKINEWS_CONFIG = {
  apiUrl: 'https://en.wikipedia.org/w/api.php',
  pageUrl: 'https://en.wikipedia.org/wiki/Portal:Current_events',

  // Minutes between runs, and the wait after a failed run.
  pollMinutes: 180,
  retryMinutes: 10,

  // Each run reads today and the days before it, up to this many in all: editors add and fix events for a day or two
  // after it. Events already stored are left alone.
  days: 3,

  // Wikimedia asks API clients to say who they are. No address of a person here: set WIKIPEDIA_USER_AGENT to add one.
  userAgent: process.env.WIKIPEDIA_USER_AGENT ?? 'sentinel-monitor/1.0 (news collector; reads Portal:Current_events)',

  delayBetweenRequestsMs: 1_000,
};

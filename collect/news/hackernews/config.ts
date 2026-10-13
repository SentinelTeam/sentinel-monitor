// Hacker News: the stories that got attention, from the Algolia search API (no key needed).
// Ported from usul (fetch/src/hn): it kept stories with 10 points or more and polled every hour. eye-of-sauron was looser
// (2 points or comments); lower `minPoints` if too little comes through.

export const HN_CONFIG = {
  apiUrl: 'https://hn.algolia.com/api/v1/search_by_date',

  // Minutes between runs, and the wait after a failed run.
  pollMinutes: 60,
  retryMinutes: 5,

  // The one place this collector drops items: a story below this is not stored. It is a popularity cut, not a topic cut:
  // HN has about 600 new stories a day and most never get a vote (same kind of exception as GDELT's casualty cut).
  minPoints: 10,

  // Every run asks for the last this many hours, not only since the last run. A story posted 40 minutes before a run
  // usually has not reached `minPoints` yet; the next runs find it once it has. Stories already stored are left alone.
  lookbackHours: 48,

  // Algolia's page size limit is 1000.
  pageSize: 1000,
  maxPages: 5,
};

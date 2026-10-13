// arXiv: the newest papers in the AI and machine learning categories, from arXiv's Atom API (no key needed).
// Ported from usul (fetch/src/arxiv): cs.AI, cs.LG, cs.CL, cs.CV and stat.ML, newest first, every 30 minutes.
// (arXiv's RSS feeds are not used: they answered with no items when we tried them on 2026-10-13.)

export const ARXIV_CONFIG = {
  apiUrl: 'https://export.arxiv.org/api/query',

  categories: ['cs.AI', 'cs.LG', 'cs.CL', 'cs.CV', 'stat.ML'],

  // Minutes between runs, and the wait after a failed run.
  pollMinutes: 30,
  retryMinutes: 5,

  // Each run reads the newest `pageSize * pages` papers. usul read 50, but a busy weekday hour has more than that
  // (about 450-700 papers a day in these categories), so 200 leaves room for a run that fails and is retried.
  // Papers already stored are left alone.
  pageSize: 100,
  pages: 2,

  // arXiv's terms of use ask for no more than one request every 3 seconds.
  delayBetweenPagesMs: 3_000,
};

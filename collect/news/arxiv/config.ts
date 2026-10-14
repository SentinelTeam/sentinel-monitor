// arXiv: the newest papers in the AI and machine learning categories, from arXiv's Atom API (no key needed).
// Ported from usul (fetch/src/arxiv): cs.AI, cs.LG, cs.CL, cs.CV and stat.ML, newest first, every 30 minutes.
// (arXiv's RSS feeds are not used: they answered with no items when we tried them on 2026-10-13.)

export const ARXIV_CONFIG = {
  apiUrl: 'https://export.arxiv.org/api/query',

  categories: ['cs.AI', 'cs.LG', 'cs.CL', 'cs.CV', 'stat.ML'],

  // Minutes between runs, and the wait after a failed run.
  pollMinutes: 30,
  retryMinutes: 5,

  // Each run reads pages of the newest papers, one after the other, until it reaches a page whose papers are all stored already:
  // from there on there is nothing new. arXiv's API gets its papers in one batch a day (about 450-700 on a weekday, more after a
  // weekend), not as they are submitted, so a fixed window of the newest 200 left most of a batch behind: on 2026-10-14 we had
  // 43% of the papers of the four days before. `maxPages` only bounds a run that finds nothing stored (a first run, or a database
  // that was emptied): 15 pages is 1,500 papers, more than the largest batch seen (a Monday: 323 + 271 + 573).
  pageSize: 100,
  maxPages: 15,

  // arXiv's terms of use ask for no more than one request every 3 seconds.
  delayBetweenPagesMs: 3_000,
};

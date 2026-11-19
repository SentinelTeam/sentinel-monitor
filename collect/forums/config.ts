// The forums built on ForumMagnum, read through their public GraphQL endpoint (no key). One collector for all of them: only the
// address and the origin differ.
//
// The Alignment Forum is not listed: it is a view of LessWrong. A post or comment there has the same id on lesswrong.com with
// `af: true`, so the LessWrong entry already holds it (the post is tagged `alignment-forum`, see transform.ts).

export interface Forum {
  origin: string; // the news_articles origin of its posts
  graphql: string;
}

export const FORUMS: Forum[] = [
  { origin: 'lesswrong', graphql: 'https://www.lesswrong.com/graphql' },
  { origin: 'ea-forum', graphql: 'https://forum.effectivealtruism.org/graphql' },
];

export const FORUMS_CONFIG = {
  // Minutes between runs, and the wait after a failed run.
  pollMinutes: 30,
  retryMinutes: 5,

  // Every run reads back this far, not only since the last run: what is stored is left alone, so it costs a few requests and
  // makes a run that was down for a day or a failed run heal itself.
  lookbackHours: 48,

  // The forums' own limit on a page is 1000; the answers are large (full post text), so posts come in smaller pages.
  postPageSize: 50,
  commentPageSize: 200,
  maxPages: 20, // a stop for a loop that never reaches the lookback (a forum with a year of comments in 48 h is not real)

  // Wait between two requests to the same forum.
  pauseMs: 300,
};

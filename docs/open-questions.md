# Open questions

What is not decided yet, by design. Each design's own document says how it works today; this file keeps the questions that are still open, so the designs read as descriptions.

## Analysis pipeline

See [analysis-pipeline.md](designs/analysis-pipeline.md).

1. **Thresholds.** Whether 5 and 6 are right. Pick from a measured sample of real items, not by guess.
2. **Stage 2 models and batch size.** One item per call, or about 5? Which model?
3. **Report size.** How many items at most go into one report call, and what the desk sections do when a desk has hundreds.
4. **Late news.** Whether a report may be re-generated for a day (a second `digests` row for the same date).

## Reddit collector

See [collect/reddit/README.md](../collect/reddit/README.md).

1. **Score refresh.** Posts under 72 hours old could be re-read (`/api/info`, 100 per request) so `reddit_post_snapshots` shows a score over time. Not built: a post gets a snapshot only when a poll sees it.
2. **Subreddit info.** Subscribers, activity and private or banned status from `/r/{sub}/about`, once a day. Not built.
3. **Discovery.** Finding new subreddits (search, popular, new, sidebar links) and classifying them with a model or a person. Not built: the registry is the seed list.
4. **Tier ranges.** The four ranges are starting values. Tune them from how many polls come back empty and how many hit the page limit.
5. **Throughput.** Database round trips per job limit it before the keys do.

## Twitter collector

See [collect/twitter/README.md](../collect/twitter/README.md).

1. **Engagement over time.** Likes and views are not stored; a tweet is read once.
2. **Finding accounts.** Accounts are added by hand, in Settings. Nothing suggests new ones.
3. **Renamed and missing accounts.** A renamed account is not found again by itself, and a `not_found` account is never retried automatically. A monthly re-check by `user_id` would do it.
4. **Quota.** How fresh the timelines are is set by the API plan: on a small plan the adaptive intervals stretch toward once a day for most accounts.
5. **Tier ranges.** Starting values, to be tuned from real polls.

## Ask over a list

See [twitter-ask.md](designs/twitter-ask.md).

1. **Run it for real.** No ask of real size has run against a real model. The filter and summary prompts are first drafts, and the costs ($0.00155 per filter call of 25 tweets, $0.12 per summary) are estimates.
2. **The limit.** 10,000 distinct tweets per ask, about 75 cents at most. Above it the API refuses the ask and says to narrow the list or the window.
3. **The budget.** Asks count toward the same daily cap as the pipeline; when it is used up, an ask waits in `queued`.
4. **The summary size.** One summary call reads the newest 400 passed tweets. A summary of more (a second pass over groups of tweets) is not designed.
5. **Keeping asks.** Every ask and its answer is kept. Deleting old ones, and asks saved to run every week for a list, are not designed.
6. **Other sources.** An ask reads tweets only.


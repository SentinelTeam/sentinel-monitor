# hackernews

Collects the Hacker News stories that got attention, using [Algolia's HN search API](https://hn.algolia.com/api). Needs no key.

## Description

Every hour it asks for the stories of the last 48 hours that have 10 points or more, and stores them in `news_articles` with `origin = 'hn'`. It runs as the `hn` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:hn` (it loops until you stop it with Ctrl-C, and finishes the run in progress first).

Why 48 hours and not "since the last run": a story posted 40 minutes before a run has usually not reached 10 points yet. Looking back two days lets a later run pick it up. Stories already stored are left alone, so the overlap costs nothing. It was tested live: the second run over the same window stored 0 rows.

The threshold is the one usul used (10 points). eye-of-sauron used 2 points or comments. Change `minPoints` in `config.ts` if too little comes through. It is a popularity cut, not a topic cut, in the same way as GDELT's casualty cut: HN gets about 600 new stories a day and most never get a vote.

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the API address, the interval, the point cut, the look-back window |
| `types.ts` | The fields of an Algolia hit that we read |
| `fetch.ts` | Builds the search URL (the `>=` and `>` must be URL-encoded: a raw one gives HTTP 400) and reads every page |
| `transform.ts` | Turns a hit into a `news_articles` row |
| `main.ts` | The loop: fetch, transform, store, wait |
| `tests/` | The tests, and `sample.search.json`: six real hits from 2026-10-13 |

Storing is done by `../_shared/save.ts`.

## Final row

| Column | Value |
|---|---|
| `external_id` | the HN story id (`objectID`) |
| `url` | the story's link. A post with no link (Ask HN, Launch HN) gets its page, `https://news.ycombinator.com/item?id=<id>` |
| `title` | the story's title |
| `body` | the post's own text, as plain text, when it has one. A link story has none, so the article text service fetches the linked page |
| `author` | the HN user |
| `published_at` | when it was posted, in UTC |
| `feed_tags` | `hackernews`, `tech` |
| `lang` | empty |

## Things to know

- **The same link can appear twice.** Someone can submit a link that was already posted; each submission is its own HN story, so it is its own row. In a 48-hour sample, 242 rows had 239 distinct URLs.
- **Some pages can't be fetched.** *Review note, 2026-10-13: delete once reviewed.* On the server (first day): of 245 stories, 173 were fetched, 5 kept and 67 (27%) failed. In the last 30 failures in the log, 20 were 401, 403 or 429 (paywalls and sites that block bots or our IP), 7 were pages with too little text, and the rest a video page, a 419 and a network error. A story whose page fails is judged on its title alone; we decided not to chase this (no retry or other route) until report quality shows it matters.
- **Points and comments are not stored.** `news_articles` has no column for them.

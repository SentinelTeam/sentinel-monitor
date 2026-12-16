# collect/

This layer is fully separated from analysis or report. The only target of this service, is to pull data that might prove relevant later. 

## Collectors

| Folder | Source | Writes to |
|---|---|---|
| [reddit/](reddit/) | Reddit posts and comments | `reddit_subreddits`, `reddit_posts`, `reddit_comments`, and their snapshot tables |
| [twitter/](twitter/) | Twitter/X timelines | `twitter_accounts`, `tweets` |
| [chan/](chan/) | 4chan (g, biz, his, k, int, news, sci): live threads followed every 2.5 minutes, archived threads read once more; every post stored | `chan_threads` (what was handled), `chan_posts` |
| [forums/](forums/) | LessWrong and the EA Forum (the Alignment Forum is part of LessWrong): posts and comments, every 30 minutes | `news_articles` (posts), `forum_comments` |
| [news/](news/) | Outlets, wires, government, AI labs, papers (`rss/`, `gdelt/`, `hackernews/`, `arxiv/`, `wikinews/`, `gmw/`, `anthropic/`, `alignment/`, `swpc/`) | `news_articles` |

## How the folders are laid out

```
collect/
  _shared/          helpers every collector uses
  reddit/           writes the reddit_* tables
  twitter/          writes tweets and twitter_accounts
  chan/             writes chan_posts and chan_threads (4chan)
  forums/           writes news_articles (posts) and forum_comments (LessWrong, EA Forum)
  news/             writes news_articles
    _shared/        code only the news collectors use (the insert into news_articles)
    rss/            RSS/Atom feeds, listed in config.ts (including the Google Alerts)
    gdelt/          GDELT: a file of articles every 15 minutes
    hackernews/     Hacker News: stories with 10+ points, from Algolia's search, every hour
    arxiv/          arXiv: the newest papers in five AI/ML categories, from its Atom API, every 30 minutes
    wikinews/       Wikipedia current events: the events of the last 3 day pages, every 3 hours
    gmw/            GMW military news (Chinese): the front page of mil.gmw.cn, every 6 hours
    anthropic/      Anthropic's news, research and engineering posts: its sitemap, every 3 hours
    alignment/      OpenAI's and Anthropic's misalignment reports and alignment posts, Anthropic's system cards, and posts of AI evaluators (UK AISI, Apollo Research, Transluce, Irregular): the pages that list them, every 3 hours
    swpc/           NOAA space weather alerts, watches and warnings: a JSON file, every 15 minutes
```

- **A top-level folder owns a family of tables.** `reddit/` fills the `reddit_*` tables, `twitter/` fills `tweets`, and `news/` fills `news_articles`. When you add a source, the first question is which table it writes to. That tells you the folder.
- **Inside a group, each folder is one way of filling the table.** `rss/` and `gdelt/` both write `news_articles`, but what they receive is different: RSS feeds, and a tab-separated file. A source that differs only by its URL is not a new folder; it is a line in `rss/config.ts`. Even one that reads its links and ids differently, like Google Alerts, stays in `rss/` as a feed with a setting. A source that needs its own code gets its own folder.
- **Reddit and Twitter have one way each, so they have no subfolders.** News has several, which is why it has a level of its own.
- **The group is named after the table, not after the kind of publisher.** The folder holds arXiv, AI lab blogs, government feeds and GDELT, so "traditional news" would have described only part of it.
- **An underscore marks shared code, not a source.** `_shared/` holds what the folders next to it use, so `news/_shared/save.ts` is about `news_articles`, and `collect/_shared/util.ts` is for every collector.
- **Tests live in a `tests/` folder** inside each collector, with their sample data.

## Adding a collector

A collector gets items from one source into that source's table. Use the following instructions if you want to contribute:

**A collector is a few files, each with one job.** Most collectors are one folder shaped like this; `news/rss/` and `news/gdelt/` are the examples to copy.

- **`config.ts`:** everything you would want to tune, and nothing else: URLs, the list of feeds, thresholds, intervals. No logic, so changing a setting never means reading code. (`gdelt/config.ts` holds the casualty thresholds and the bad-host list.)
- **`fetch.ts`:** gets the raw data from the source and returns it as it came. It deals with the network, authentication, timeouts and the container format (RSS, a zip file). It throws when something fails and does not catch anything: `main.ts` decides what a failure means.
- **`transform.ts`:** turns the raw items into rows for your table. Keep it to pure functions with no network and no database, so you can test it against a saved real response (`gdelt/tests/sample.gkg.tsv` is five real lines from GDELT). This is where you may drop duplicates, items outside the time window, and broken items, and nothing else. Don't call an LLM and don't filter by topic: relevance is decided later in `analyze/`, so a better prompt can be re-run over old data, and an item dropped here can't be recovered. GDELT is the one exception, because a single file holds thousands of articles; see [its README](news/README.md).
- **Storing:** one function that inserts a batch of rows and skips the ones already stored. `news/_shared/save.ts` does this for `news_articles`. A source with its own table gets its own function, next to the collector, or in `_shared/` if other collectors use it. Keep SQL out of `transform.ts`.
- **`main.ts`:** ties them together: fetch, transform, store, on a loop (see "Run as a loop" below). It catches errors, logs a one-line summary of each run, and closes the database connection when it stops.
- **`probe.ts` (optional):** fetches the source and prints what it contains without writing anything. Run it before you trust a new source (`rss/probe.ts`).

Reddit and Twitter work differently. They poll thousands of targets taken from a queue in the database (subreddits, accounts), so they have a scheduler, a `jobs/` folder and a store file instead. Their READMEs explain them.

**Fill the shared columns.** Every source table has `external_id`, `url`, `author`, `body`, `published_at` and `collected_at`, and the view `analyzable_items` reads those, so a source that leaves them empty is invisible to the analysis. 

**Make a second run harmless.** Collectors restart and runs overlap, so the same item will arrive twice. `external_id` is unique in each table; insert with `ON CONFLICT DO NOTHING`, or update only the fields that are allowed to change, such as a score.

**Run as a loop.** Keep your own timer, finish the current run when you get SIGTERM, close the database connection, and log to stdout. Docker Compose handles restarts and logs. Read `DATABASE_URL` and your keys from the environment; the key names go in the root `.env.example`.

### Steps for a new source

1. Add its table in `store/schema/`, a branch for it in `analyzable_items`, and generate a migration. Adding a source touches a few other places too; see "Changing the schema" in [store/README.md](../store/README.md).
2. Add the collector folder with the files described above (`config.ts`, `fetch.ts`, `transform.ts`, `main.ts`, and a store function). Shared code goes in a `_shared/` folder next to the collectors that use it.
3. Add a service in `deploy/docker-compose.yml`, and a row in the services table of [deploy/README.md](../deploy/README.md).
4. Add a row to the table at the top of this file.

# collect/

The collection layer. Each folder fetches one kind of source and writes it to that source's own table in the store. No analysis happens here. See the [root README](../README.md) for the overall architecture.

## Collectors

| Folder | Source | Language | Origin | Writes to | Status |
|---|---|---|---|---|---|
| [reddit/](reddit/) | Reddit posts and comments | Go | `../reddit` | `reddit_posts`, `reddit_comments` | to move in |
| [twitter/](twitter/) | Twitter/X timelines | TS | rewrite of `../nuno-sampere-twitter-public-tools/twitter-tools-public` | `twitter_accounts`, `tweets` | running alongside the old worker |
| [traditional-news/](traditional-news/) | Outlets, wires, government, AI labs, papers | TS (Bun) | `../usul/fetch`, plus CNN and xAI ported from eye-of-sauron | `news_articles` | to move in |
| [sync/](sync/) | Copies tables from the existing tools into the source tables | TS | new | all of the above | to build |
| `4chan/` | 4chan boards | Go | `../dredge4us` | `chan_posts` | deferred until after the migration |

## The collector contract

Every collector follows these rules, whatever language it is written in:

1. **Collect, don't judge.** Make no LLM calls and drop nothing for being irrelevant. You may drop duplicates, items outside the time window, and broken items. Relevance is decided in `analyze/`, so a better prompt can be re-run over old data.
2. **Write to your source's table and nowhere else.** Each source has its own typed table (see [Store](../README.md#store)). Until a collector writes there directly, it keeps writing to its old tables, and [sync/](sync/) copies the rows across.
3. **Fill the shared core columns.** Every source table has `external_id`, `url`, `author`, `body`, `published_at`, and `collected_at`. The cross-source view `analyzable_items` depends on these. Anything specific to a source goes in its own typed columns, never in a JSON blob.
4. **Be idempotent.** `external_id` is unique per table. Insert with `ON CONFLICT DO NOTHING`, or update only the fields that are allowed to change (score, comment count). Running a collector twice must not create duplicates.
5. **Use UTC timestamps.** `published_at` is the time from the source; `collected_at` is when you fetched it.
6. **Config comes from the environment.** Read `DATABASE_URL`. Keys specific to a source go in that collector's `.env.example`. Never commit `.env` files or compiled binaries.
7. **Run in the foreground, keep your own timer, and log to stdout.** A collector loops on its own interval, finishes a run in progress when it gets SIGTERM, and closes its database connection. `deploy/` (Docker Compose) handles restarts and logs, one service per collector.

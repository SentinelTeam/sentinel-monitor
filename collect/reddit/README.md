# collect/reddit

This folder is for collecting Reddit posts and comments. The code comes from the collection part of `../reddit`. The analysis and report parts of that repo go to `analyze/legacy/reddit`.

## What moves in

Paths are relative to `../reddit`.

| Path | Purpose |
|---|---|
| `pkg/reddit/` | Reddit clients: OAuth, JSON, RapidAPI, Android-spoofed |
| `pkg/discovery/`, `pkg/frontier/` | Finding subreddits and BFS crawl |
| `daemons/cmd/collector` | Country/city/region and ai_focus collectors (the current ones) |
| `daemons/cmd/data-daemon`, `realtime-daemon` | Snapshot collection and tier-0 polling |
| `daemons/cmd/discovery-daemon`, `crawler-daemon` | Subreddit discovery |
| `migrations/` (collection tables only) | `subreddits`, `post_snapshots`, `comment_snapshots`, the `pending_*` queues |

## Open issues before the move

- `internal/db` and `internal/models` are used by both collection and analysis. They need to be split, or turned into a shared module that both layers depend on.
- About 15 Go modules point at each other with `replace` paths. These paths must be rewritten for the new layout, or replaced by a root `go.work`.
- **Do not copy** `migrations/migrate.sh` (it contains a leaked credential), the compiled binaries in `daemons/bin/`, `server/sentinel-server` or `sentinel-reddit-cli`, `.env`, or `.claude/worktrees/`.

## Writes

Directly to `reddit_subreddits`, `reddit_posts`, `reddit_comments` and the two snapshot tables.

## Backfill (posts)

The live collector's first poll of a subreddit reads one page (100 posts) as a baseline, so a subreddit we started watching late has thin older days. `pnpm collect:reddit:backfill` does the deep read the old reddit tool called `--backfill-until`: it pages `/r/<sub>/new` with `after` cursors, 100 per page, until a post older than the cutoff or 10 pages (Reddit allows about 1,000 items per listing).

```bash
pnpm collect:reddit:backfill -- --subs claudeai,delhi,ebola --days 7   # a trial on a few subreddits
pnpm collect:reddit:backfill -- --days 7                               # every active subreddit, tier 0 first
pnpm collect:reddit:backfill -- --until 2026-10-02 --rpm 40            # to a date, at 40 requests a minute
pnpm collect:reddit:backfill -- --days 7 --resume                      # continue an unfinished run
```

**Stopping and resuming.** A run over every subreddit takes about 45 to 65 minutes at 60 requests a minute (about 2,800 requests: most subreddits need 1 to 3 pages, the busiest 10). Ctrl-C once stops cleanly: the subreddits in flight finish, nothing is lost, and the progress is kept in `.reddit-backfill-state.json` (git-ignored). `--resume` then skips the subreddits already done and sends no request for them. Ctrl-C twice quits at once; the posts of the subreddits that were in flight are then not saved (their pages are read before they are stored), and they are done again next time. A subreddit that failed is not recorded as done, so a resumed run tries it again. The progress file is for one cutoff date: a run with a different `--days` or `--until` starts again. When a run finishes with nothing failed, the file is removed.

- **Posts only.** Comments cannot be backfilled this way (their listing has the same ceiling, and a busy subreddit's 1,000 comments are hours, not days).
- **It shares the two Reddit keys with the live collector,** which uses about 116 of the 200 requests a minute the keys allow. So the backfill has its own limit (`--rpm`, default 60) across all its workers.
- **It writes with the live collector's own functions** (`savePosts`: the post, and a snapshot), so rows are identical and a second run adds nothing. It never changes a subreddit's polling interval or failure counters.
- **A subreddit that hits the ceiling** before the cutoff is listed at the end ("hit the 1,000 cap"): its older posts cannot be reached. Reddit's own ceiling ends with a slightly short last page (995 items seen), which counts as a cut, not as the end of the subreddit.
- A private or banned subreddit (403, 404) is counted as "private or gone", not as a failure. Other errors are listed: run again with `--subs`.
- It writes to the database in `.env` and refuses `defaultdb`.

**Measured on 2026-10-09** (a trial of three subreddits against the real API, into a local database): 21 requests, 0.7 minutes at 30 requests a minute, 1,991 posts. claudeai and delhi hit the ceiling (995 posts each) but still reached 2 Oct 23:05 and 20:44, almost the whole week; ebola, a quiet subreddit, needed one page.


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

- **Now:** reddit's own database (`post_snapshots`, `comment_snapshots`). [../sync](../sync/) copies these rows into `reddit_posts` and `reddit_comments`.
- **Target:** write to `reddit_posts` and `reddit_comments` directly. Or, if day 1 shows reddit's existing tables can serve as the source tables, keep them and drop the sync.

# collect/sync

These are temporary jobs that copy rows from the existing tools' tables into the new per-source tables. They let cross-source analysis start before any collector is rewritten.

## Jobs

| Job | Reads | Writes | Notes |
|---|---|---|---|
| `reddit` | `post_snapshots`, `comment_snapshots` (+ `subreddits`) | `reddit_posts`, `reddit_comments` | `external_id` is the reddit id. A new snapshot of an existing item updates `score` and `num_comments`. **May not be needed:** day 1 checks whether reddit's tables can serve as the source tables directly. |
| `twitter` | `tweets0x001` | `tweets` | `external_id` is `tweet_id`. |
| `news` | usul `sources0x002` | `news_articles` | **Copies news origins only.** usul's reddit, twitter, and 4chan rows are copies of the originals and would be counted twice. |
| `eye-of-sauron` | `sources`, `"sources-ai"` | `news_articles` | Only needed until eye-of-sauron is retired (see [traditional-news](../traditional-news/)). Skips URLs that are already present. |

## Rules

- Jobs are idempotent: each one upserts on `external_id`, so a re-run leaves the row counts unchanged.
- Each job stores a watermark (the last source timestamp it copied) and resumes from there.
- Jobs read through a read-only DB role.
- A job is deleted as soon as its collector writes to its source table directly.

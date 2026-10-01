# collect/twitter

Collects Twitter/X timelines for a list of tracked accounts. The code comes from `../nuno-sampere-twitter-public-tools/twitter-tools-public`.

## What moves in

| Path (relative to the origin repo) | Purpose |
|---|---|
| `worker/src/` | Fetches timelines via RapidAPI twitter-api45, at most one request per 600ms, on a 30-minute loop |
| `worker/lists/*.txt` | Seed lists of accounts (ai-og, forecasting, whitehouse, signal, all) |
| `worker/src/scripts/` | Bulk-insert of accounts and the SQL that creates `tweet_accounts` and `tweet_lists` |

The filter-job API in `server/` is analysis, not collection. It stays out of this folder, and its replacement is planned for `analyze/`.

## Open issues before the move

- `tweets0x001` has no `CREATE TABLE` anywhere in the repo. Its schema has to be reconstructed from the live database and written as a migration.
- This collector runs on a personal host (`tweets.nunosempere.com`), not on DigitalOcean. Moving it to org infrastructure is a follow-up task.
- **Do not copy** the compiled binaries (`server/server`, `server/twitter-server`, `worker/fetcher`).

## Writes

- **Now:** `tweets0x001`. [../sync](../sync/) copies it into `tweets`.
- **Target:** write to `tweets` directly.

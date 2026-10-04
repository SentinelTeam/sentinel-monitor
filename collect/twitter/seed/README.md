# Twitter seed list

Starting list for the `twitter_accounts` registry. `collect/twitter/seed.ts` loads it; nothing here is read at runtime.

## legacy-accounts.csv.gz

A one-time export (2026-10-04, cluster `db-postgresql-nyc3-prospector`, database `postgres-prospector-pool`) of the old twitter worker's `tweet_accounts` table, with each account's memberships in `tweet_lists`: 2,807 accounts in 27 lists. Committed so the repo never needs credentials for the old database. `seed.ts` reads the gzipped file directly.

Columns: `username`, `legacy_list` (the old single-list column, mostly empty), `lists` (every `tweet_lists` list the account is in, `;`-separated, matched case-insensitively).

To recreate it, run from the repo root with the old database's connection string. Port 25061 is a connection pooler, so the read-only guard is a transaction rather than a startup option:

```bash
psql "<old twitter database URL>" <<'SQL'
BEGIN READ ONLY;
\copy (SELECT a.username, coalesce(a.list, '') AS legacy_list, coalesce((SELECT string_agg(l.name, ';' ORDER BY l.name) FROM tweet_lists l WHERE lower(a.username) = ANY (string_to_array(lower(replace(l.usernames, ' ', '')), ','))), '') AS lists FROM tweet_accounts a ORDER BY lower(a.username)) TO 'collect/twitter/seed/legacy-accounts.csv' WITH CSV HEADER
ROLLBACK;
SQL
gzip -9 collect/twitter/seed/legacy-accounts.csv
```

Export date and source cluster go in the commit message that adds or updates the file.

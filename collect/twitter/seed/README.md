# Twitter seed list

Starting list for the `twitter_accounts` registry. `collect/twitter/seed.ts` loads it; nothing here is read at runtime.

## legacy-accounts.csv.gz

A one-time export of the account table of an earlier tool, with each account's lists: 2,807 accounts in 27 lists. Committed so the collector can be seeded with no access to that tool's database. `seed.ts` reads the gzipped file directly.

Columns: `username`, `legacy_list` (an older single-list column, mostly empty), `lists` (every list the account is in, `;`-separated, matched case-insensitively).

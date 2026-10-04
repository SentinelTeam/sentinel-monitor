# Reddit seed lists

Starting lists for the `reddit_subreddits` registry. `collect/reddit/seed.ts` loads them; nothing here is read at runtime.

## legacy-subreddits.csv.gz

A one-time export (2026-10-04, cluster `…94422`, database `reddit-sentinel`) of the old reddit tool's `subreddits` table: 272,310 subreddits, of which 1,166 were classified by the old tool (tier 0 and 1 with a type). Committed so the repo never needs credentials for the old database. `seed.ts` reads the gzipped file directly.

To recreate it, run from the repo root with the old database's connection string:

```bash
psql "<old reddit database URL>" -c "\copy (
  SELECT lower(name)       AS name,
         tier,
         monitoring_type,
         country_code,
         region,
         subscribers,
         is_nsfw,
         primary_language,
         is_active,
         is_threat_channel,
         discovery_source
  FROM subreddits
  ORDER BY tier, subscribers DESC NULLS LAST
) TO 'collect/reddit/seed/legacy-subreddits.csv' WITH CSV HEADER" && gzip -9 collect/reddit/seed/legacy-subreddits.csv
```

Export date and source cluster go in the commit message that adds or updates the file.

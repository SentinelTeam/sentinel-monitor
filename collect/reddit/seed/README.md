# Reddit seed lists

Starting lists for the `reddit_subreddits` registry. `collect/reddit/seed.ts` loads them; nothing here is read at runtime.

## legacy-subreddits.csv.gz

A one-time export of the `subreddits` table of an earlier tool: 272,310 subreddits, of which 1,166 were classified (a tier and a type: AI, country, city, cyber, region, health and others). Committed so the collector can be seeded with no access to that tool's database. `seed.ts` reads the gzipped file directly.

- The classified subreddits that have a type are loaded as `active`; their type becomes the scope (`ai`, `country:XX`, and so on).
- The rest are loaded as `candidate`: known, not polled.

Columns: `name` (lowercase), `tier`, `monitoring_type`, `country_code`, `region`, `subscribers`, `is_nsfw`, `primary_language`, `is_active`, `is_threat_channel`, `discovery_source`.

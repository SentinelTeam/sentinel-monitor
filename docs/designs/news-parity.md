# News collection: parity with usul and eye-of-sauron

**As of 2026-10-06.** This doc compares our news collector (`collect/news`) with the two older tools, source by source. It covers what each one fetches, how often, and what it keeps. Goal: ours collects at least everything they did, and does it better. Reviewed before any code changes.

How it was checked: by reading the code of all three tools, and by querying our `news_articles` table (read-only). The full list of sources, including social media and the ones only on a roadmap, is in [sources.md](sources.md). Usul's database wasn't queried. The query is at the end, if you want to run it yourself.

## The short answer

- **Feeds both old tools had, we have too, often more completely.** All 22 of usul's RSS feeds except one dead one. All 18 Google Alerts feeds, including two that eye-of-sauron configured but never actually fetched. The AI lab feeds, DSCA, White House and Global Biodefense.
- **Six sources are missing:** Hacker News, GDELT, arXiv, Wikipedia current events, GMW (Chinese military news) and Anthropic. CNN is not a gap: all its feeds are dead.
- **Our collector is already better at:** the dedup key, how often feeds are polled, keeping the Google Alerts snippet, and saving everything instead of dropping items at fetch time.
- **Neither old tool has tests. Ours has six unit tests, but none for saving or for feed failures.**

## Source by source

✓ = has it · – = doesn't · **bold** = what to do

| Source | usul | eye-of-sauron | Ours | Gap |
|---|---|---|---|---|
| 22 RSS feeds (tech/AI, India, Russia) | ✓ every 6 h, last 48 h only | – | ✓ 21 of them, every 30 min, no age cut | The Batch (deeplearning.ai) returns 404; **look for its new URL** |
| Google Alerts | ✓ 18 feeds (2 of its 20 keywords share another's URL) | ✓ 16 feeds (4 keywords missing from its map, China Taiwan and Russia Ukraine never fetched) | ✓ all 18 feeds, keyword kept in `feed_tags` | none |
| OpenAI, DeepMind | ✓ every 6 h | ✓ every 6 h | ✓ every 30 min | none |
| Anthropic | rsshub.app (third party) | rsshub.app | `collect/news/anthropic` (2026-10-14): the sitemap, then each page's own dates; not a scraper of listing pages | `done` |
| xAI | – | weekly digest of @xAI and @elonmusk tweets | – | **belongs to the Twitter collector**: check that both accounts are in it |
| DSCA arms sales | ✓ last 24 h | ✓ + scrapes the page | ✓ | newest item is 8 months old: **check whether the feed moved** |
| White House actions | ✓ | ✓ | ✓ | none |
| Global Biodefense | ✓ | ✓ (Python) | ✓ | none |
| CNN | – | disabled | – | all six feeds dead (checked 2026-10-03): not a gap |
| **Hacker News** | ✓ Algolia, stories 1–2 h old with ≥10 points, hourly | ✓ same API, ≥2 points or ≥2 comments, hourly | `collect/news/hackernews` (2026-10-13): ≥10 points, hourly, last 48 h | `done` |
| **GDELT GKG** | ✓ every 15 min, only >100 killed or >1,000 wounded | ✓ same | – | **new source**; see the decision below |
| **arXiv** | ✓ newest 50 in cs.AI/LG/CL/CV and stat.ML, every 30 min | – | `collect/news/arxiv` (2026-10-13): every 30 min, pages back until a paper is already stored | `done` |
| **Wikipedia current events** | ✓ external links on the page, via the to-rss.xyz proxy, every 12 h | ✓ same | `collect/news/wikinews` (2026-10-13): reads Wikipedia directly; one row per event, with the editor's sentence as the text and the first cited source as the url (the old tools stored the cited links) | `done` |
| **GMW military** (mil.gmw.cn) | ✓ scraper, full text, every 12 h | ✓ scraper + translation | `collect/news/gmw` (2026-10-14): reads the front page and lets the article text service fetch the articles, so it is not a scraper of articles | `done` |

## How ours compares in behaviour

| | usul | eye-of-sauron | Ours |
|---|---|---|---|
| What gets stored | everything fetched | **only items an LLM judged "existentially important"**; the rest is lost and re-judged every cycle | everything fetched; relevance is decided in `analyze/` |
| Dedup key | origin + **first 50 characters** of a URL slug: different articles with a long shared prefix collide and are silently dropped (likely every DSCA notice after the first) | URL | origin + the feed's guid, or a hash of the cleaned URL |
| Same article in two feeds | two rows | first one wins | two rows, same URL (indexed for cross-source dedup later). For Google Alerts, one row with both keywords |
| Polling | 30 min to 12 h, depending on the source | 15 min to 12 h | every 30 min for all feeds |
| Body | feed summary; empty for Google Alerts, GDELT and Wikipedia | full text via a private readability service (trastos.nunosempere.com), then lynx | feed summary, including the Google Alerts snippet |
| Feed down | logged, retried next cycle | logged; some loops retry instantly with no pause | logged, retried next run; the run fails only if every feed fails |
| Process | long-running loops, one systemd service per collector (its Docker setup was added recently and is not a guide to what runs) | long-running loops under systemd | run once, every 30 min, by `infra/jobs.ts` |
| Tests | none for news | none | 6 unit tests for `toArticle` |

## Bugs and gaps on our side

1. **Simon Willison's bodies are empty.** It's an Atom feed whose text is in `summary`, and `toArticle` doesn't read that field. Easy fix, with a test.
2. Indian Express bodies are empty too, but the feed itself sends empty content. Nothing to fix.
3. No full article text. Usul doesn't have it either, so it isn't needed for parity. Eye-of-sauron had it, through a private service we can't count on. Defer until analysis shows it needs more than the summary.
4. `collect/news/README.md` describes the earlier plan (one folder per collector, writing to usul's table). Rewrite it after this work.

## Tests to add

Today: 6 unit tests on turning a feed item into a row. Missing:

- **Saving** (integration): a new article is inserted; the same article again is not duplicated; a Google Alerts article seen under a second keyword gets both tags.
- **Feed failures** (integration, feeds served from saved files, never the network): one feed down while the others are saved; every feed down → the run exits with an error; a timeout; malformed XML.
- **Feed list sanity** (unit): no two feeds share a URL or origin; every URL parses.
- **Each new source:** a test against a saved real response (HN JSON, a GDELT zip, arXiv Atom, the Wikipedia page, a GMW page).

`pnpm collect:rss:probe -- <feed URL or name>` stays the manual live check of one feed: whether it still answers, how old its newest item is, and what the collector would store.

## Decisions for later (one per new source)

- **GDELT volume.** One GKG file holds tens of thousands of rows every 15 min, so storing them all is too much. Both old tools keep only rows with >100 killed or >1,000 wounded. That breaks "save everything", but it's the only practical choice. Recommendation: keep the same cut, and record it in the collector.
- **Hacker News threshold.** (Settled 2026-10-13: each hourly run looks back 48 hours, so a story that takes off later is still found.) Both old tools check points once, when a story is 1–2 hours old, so stories that take off later are missed. Options: save every story (roughly 1,000 a day; measure first), or re-check later.

## Suggested order of work

Each step is one commit, with its tests. CI checks it.

1. Fix the Atom `summary` body. Add the saving and failure tests for the current collector.
2. Hacker News.
3. GDELT.
4. arXiv.
5. Wikipedia current events.
6. Anthropic scraper; check DSCA and The Batch.
7. GMW scraper.
8. Rewrite the README. Then a week side by side with usul, comparing URLs.

## Usul's live data (not queried)

Read-only, against `defaultdb`, run by hand:

```sql
BEGIN READ ONLY;
SELECT origin, count(*) AS n, max(date_created)::date AS newest
FROM sources0x002
WHERE date_recorded > now() - interval '30 days'
GROUP BY origin ORDER BY n DESC;
ROLLBACK;
```

It shows which usul sources actually run today. Its collectors ran as systemd services; the Docker setup was added recently, so it doesn't show what runs.

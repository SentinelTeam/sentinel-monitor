# collect/news

This folder collects news: news outlets, wire services, government feeds, AI lab blogs, and papers. Social media sources live elsewhere: Reddit, Twitter, and 4chan.

It merges two older implementations that collected mostly the same feeds:

- **usul `fetch/`** (Bun + TypeScript). **This is the base.** It saves everything it fetches, already runs in compose, and is actively developed.
- **eye-of-sauron `server/sources/`** (Go + one Python collector). Being retired. Each feed it covers is either already in usul or gets ported to TS.

Each collector is a folder with `main.ts`, `fetch.ts`, `transform.ts` and `config.ts`. The code that both collectors use is in `_shared/`: `save.ts`, the insert with dedup. The feed-reading code (the `Feed` type, the row builder, one pass over a list of feeds) is in `rss/`, because nothing else uses it.

```
news/
  _shared/  save.ts (the insert, used by rss/ and gdelt/)
  rss/      README.md (what a feed is), config.ts (the feed list), google-alerts.ts, feed.ts, collect.ts, fetch.ts, transform.ts, main.ts, probe.ts, tests/   <- built
  gdelt/    config.ts, types.ts (the GKG file format), fetch.ts, transform.ts, main.ts, tests/ (a test and its sample data)  <- built
  hackernews/  config.ts, types.ts, fetch.ts, transform.ts, main.ts, tests/ (a test and real hits)  <- built
  arxiv/       config.ts, fetch.ts, transform.ts, main.ts, tests/ (a test and real Atom entries)  <- built
  wikinews/    config.ts, types.ts, fetch.ts, transform.ts (the wikitext parser), main.ts, tests/ (two real day pages)  <- built
  gmw/         config.ts, types.ts, fetch.ts, transform.ts (the front page parser), main.ts, tests/ (a saved front page)  <- built
  anthropic/   config.ts, types.ts, fetch.ts, transform.ts (sitemap and page head), main.ts, tests/ (the sitemap and two page heads)  <- built
  alignment/   config.ts (the pages), types.ts, fetch.ts, transform.ts (the list parsers), main.ts, tests/ (the pages)  <- built
  swpc/        config.ts, types.ts, fetch.ts, transform.ts (the message parser), main.ts, tests/ (nine real alerts)  <- built
  labs/ ...                                                                        <- not built yet (OpenAI and DeepMind are feeds in rss/)
```

**Built so far:** `rss/`, `gdelt/`, `hackernews/`, `arxiv/`, `wikinews/`, `gmw/`, `anthropic/`, `alignment/` and `swpc/`. `rss/` runs every 30 minutes over the RSS/Atom feeds in its `config.ts` (government, labs and the outlet feeds, plus the 18 Google Alerts from `google-alerts.ts`). The Google Alerts feeds are read slightly differently: every link is wrapped in a google.com redirect, and the guid identifies the alert entry, not the article, so a feed can set `identity: 'google-alerts'`. The other rows below get their own folder when they are built. Run it with `pnpm collect:rss`. `gdelt/` is the same kind of loop: every 15 minutes it downloads the newest GKG file and keeps the articles over the casualty cut (a failed run retries after 5 minutes). Run it with `pnpm collect:gdelt`. `hackernews/` asks Algolia once an hour for the stories of the last 48 hours with 10+ points (`pnpm collect:hn`), and `arxiv/` reads the newest 200 papers of cs.AI, cs.LG, cs.CL, cs.CV and stat.ML every 30 minutes (`pnpm collect:arxiv`). `wikinews/` reads the last three day pages of Wikipedia's current events every 3 hours and stores one row per event (`pnpm collect:wikinews`). `gmw/` reads the front page of the military section of Guangming Daily every 6 hours and stores the links of the last 3 days; the article text service fetches each article (`pnpm collect:gmw`). `anthropic/` reads anthropic.com's sitemap every 3 hours and stores the news, research and engineering posts of the last 14 days; the article text service fetches each post (`pnpm collect:anthropic`). `swpc/` reads NOAA's space weather alerts every 15 minutes (`pnpm collect:swpc`). See each folder's README.

## Feeds

| Collector | Source | From |
|---|---|---|
| `galerts` | 18 Google Alerts RSS feeds (war, nuclear, pandemic…) | usul (eye-of-sauron duplicate dropped). **Built**, inside `rss/` |
| `gdelt` | GDELT GKG | usul (eye-of-sauron duplicate dropped). **Built** |
| `hn` | Hacker News via Algolia | usul (eye-of-sauron duplicate dropped). **Built**, as `hackernews/` |
| `wikinews` | Wikipedia current events | usul (eye-of-sauron duplicate dropped). **Built** |
| `labs` | OpenAI, Anthropic, DeepMind | usul (eye-of-sauron duplicate dropped). OpenAI and DeepMind are feeds in `rss/`; Anthropic is **built** as `anthropic/` |
| `gmw` | Guangming Daily military news (front page + article text service) | usul (eye-of-sauron duplicate dropped). **Built** |
| `dsca`, `whitehouse`, `globalbiodefense` | Government and biodefense feeds | usul (eye-of-sauron Go and Python duplicates dropped) |
| `arxiv` | cs.AI, cs.LG, cs.CL, cs.CV, stat.ML | usul only. **Built** |
| `rss` | 53 feeds besides the Google Alerts (71 in all): labs, government, tech/AI, India, Russia, China, Taiwan, Ukraine | usul only. **Built** |
| `cnn` | CNN RSS | **dropped** 2026-10-03: all six feeds were dead (the newest item more than 2 years old) |
| `xai` | xAI announcements | **not here**: the `@xAI` and `@elonmusk` accounts are in the Twitter collector |

## Changes from the originals

- **The GDELT casualty threshold stays.** One GKG file holds thousands of articles every 15 minutes, so `gdelt/` keeps only those with more than 100 killed or more than 1,000 wounded, as usul and eye-of-sauron did. This is the one exception to "Save what you fetch" in the [collector guide](../README.md#adding-a-collector). GDELT often parses a year or a road number as a count (11 of 26 hits in one real file had "killed" between 1900 and 2030), so `analyze/` has to cope with false hits.
- **There is no LLM step before saving.** eye-of-sauron summarized each item and checked its importance, then saved only the items that passed. Here everything is saved, and relevance is decided in `analyze/`.
- usul's `twitter`, `reddit`, and `4chan` copiers are not part of this folder. Those sources have their own collectors.
- Old systemd units (`User=gabriel`, `User=sentinel`) and per-collector makefiles are dropped. Scheduling is done by compose in `deploy/`.

## What leaves eye-of-sauron but isn't collection

- **Importance prompts.** `CheckExistentialImportance` and `CheckExistentialImportanceChina` in `server/lib/llm/llm.go` move to `analyze/prompts/` and seed the global-risk relevance filter. They hold a curated definition of what matters, so keep them.
- **Analyst review TUI** (`client/articles`). Forecasters use it to cluster items, mark them relevant, and append picks to the weekly minutes for the Global Risks Weekly Roundup. If it's still in use, it moves to `frontend/` or `tools/`, not here.

## Retiring eye-of-sauron's collectors

1. ~~Port `cnn` and `xai` to TS.~~ Not needed: CNN's feeds are dead and xAI is covered by the Twitter collector (see the table above).
2. Run both systems side by side for a week and compare output by URL.
3. Stop eye-of-sauron's systemd units.
4. Archive the repo.

## Writes

Directly to `news_articles`, with `origin` set to the source (`gdelt`, `galerts`, `rss:<feed>`, …).

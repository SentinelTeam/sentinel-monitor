# collect/traditional-news

This folder collects traditional news: news outlets, wire services, government feeds, AI lab blogs, and papers. Social media sources live elsewhere: Reddit, Twitter, and 4chan.

It merges two older implementations that collected mostly the same feeds:

- **usul `fetch/`** (Bun + TypeScript). **This is the base.** It saves everything it fetches, already runs in compose, and is actively developed.
- **eye-of-sauron `server/sources/`** (Go + one Python collector). Being retired. Each feed it covers is either already in usul or gets ported to TS.

Each collector is a folder with `main.ts`, `fetch.ts`, `transform.ts` and `config.ts`. The shared code is in `_shared/`: `save.ts` for the insert with dedup, and `feed.ts` for what the two feed collectors, `rss/` and `galerts/`, have in common (the `Feed` type, the row builder, and one pass over a list of feeds). Each of them still has its own `fetch.ts` and `transform.ts`.

```
traditional-news/
  _shared/  save.ts, feed.ts (the RSS code rss/ and galerts/ share)
  rss/      config.ts (the feed list), fetch.ts, transform.ts, main.ts, probe.ts, tests/   <- built
  galerts/  config.ts (the 18 alerts), fetch.ts, transform.ts, main.ts, tests/   <- built
  gdelt/    config.ts, types.ts (the GKG file format), fetch.ts, transform.ts, main.ts, tests/ (a test and its sample data)  <- built
  hn/ arxiv/ wikinews/ labs/ gmw/ ...                                             <- not built yet
```

**Built so far:** `rss/`, `galerts/` and `gdelt/`. `rss/` runs every 30 minutes over the generic RSS/Atom feeds in its `config.ts` (government, labs and the outlet feeds are all entries there for now). `galerts/` has its own folder because Google Alerts feeds are different: every link is wrapped in a google.com redirect, and the guid identifies the alert entry, not the article. The other rows below get their own folder when they are built. Run it with `pnpm collect:news`. `gdelt/` is the same kind of loop: every 15 minutes it downloads the newest GKG file and keeps the articles over the casualty cut (a failed run retries after 5 minutes). Run it with `pnpm collect:gdelt`.

## Feeds

| Collector | Source | From |
|---|---|---|
| `galerts` | 18 Google Alerts RSS feeds (war, nuclear, pandemic…) | usul (eye-of-sauron duplicate dropped). **Built** |
| `gdelt` | GDELT GKG | usul (eye-of-sauron duplicate dropped). **Built** |
| `hn` | Hacker News via Algolia | usul (eye-of-sauron duplicate dropped) |
| `wikinews` | Wikipedia current events | usul (eye-of-sauron duplicate dropped) |
| `labs` | OpenAI, Anthropic, DeepMind | usul (eye-of-sauron duplicate dropped) |
| `gmw` | Guangming Daily military news (scraper) | usul (eye-of-sauron duplicate dropped) |
| `dsca`, `whitehouse`, `globalbiodefense` | Government and biodefense feeds | usul (eye-of-sauron Go and Python duplicates dropped) |
| `arxiv` | cs.AI, cs.LG, cs.CL, cs.CV, stat.ML | usul only |
| `rss` | 26 enabled feeds: labs, government, tech/AI, India, Russia | usul only. **Built** |
| `cnn` | CNN RSS | **port from** eye-of-sauron `server/sources/potpourri/cnn` |
| `xai` | xAI announcements | **port from** eye-of-sauron `server/sources/labs/xai` |

## Changes from the originals

- **The GDELT casualty threshold stays.** One GKG file holds thousands of articles every 15 minutes, so `gdelt/` keeps only those with more than 100 killed or more than 1,000 wounded, as usul and eye-of-sauron did. This is the one exception to "Save what you fetch" in the [collector guide](../README.md#adding-a-collector), chosen in [docs/designs/news-parity.md](../../docs/designs/news-parity.md). GDELT often parses a year or a road number as a count (11 of 26 hits in one real file had "killed" between 1900 and 2030), so `analyze/` has to cope with false hits.
- **There is no LLM step before saving.** eye-of-sauron summarized each item and checked its importance, then saved only the items that passed. Here everything is saved, and relevance is decided in `analyze/`.
- usul's `twitter`, `reddit`, and `4chan` copiers are not part of this folder. Those sources have their own collectors.
- Old systemd units (`User=gabriel`, `User=sentinel`) and per-collector makefiles are dropped. Scheduling is done by compose in `deploy/`.

## What leaves eye-of-sauron but isn't collection

- **Importance prompts.** `CheckExistentialImportance` and `CheckExistentialImportanceChina` in `server/lib/llm/llm.go` move to `analyze/prompts/` and seed the global-risk relevance filter. They hold a curated definition of what matters, so keep them.
- **Analyst review TUI** (`client/articles`). Forecasters use it to cluster items, mark them relevant, and append picks to the weekly minutes for the Global Risks Weekly Roundup. If it's still in use, it moves to `frontend/` or `tools/`, not here.

## Retiring eye-of-sauron's collectors

1. Port `cnn` and `xai` to TS.
2. Run both systems side by side for a week and compare output by URL.
3. Stop eye-of-sauron's systemd units.
4. Archive the repo.

## Writes

Directly to `news_articles`, with `origin` set to the collector name (`gdelt`, `galerts`, `rss:<feed>`, …).

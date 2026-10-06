# collect/traditional-news

This folder collects traditional news: news outlets, wire services, government feeds, AI lab blogs, and papers. Social media sources live elsewhere: Reddit, Twitter, and 4chan.

It merges two older implementations that collected mostly the same feeds:

- **usul `fetch/`** (Bun + TypeScript). **This is the base.** It saves everything it fetches, already runs in compose, and is actively developed.
- **eye-of-sauron `server/sources/`** (Go + one Python collector). Being retired. Each feed it covers is either already in usul or gets ported to TS.

Each collector is a folder with `main.ts`, `fetch.ts`, `transform.ts`, and `config.ts`. They share code in `shared/` (`types.ts` for the row type, `save.ts` for the insert with dedup).

```
traditional-news/
  shared/   types.ts, save.ts
  rss/      config.ts (the feed list), fetch.ts, transform.ts, main.ts, probe.ts   <- built
  gdelt/    config.ts, fetch.ts, transform.ts, main.ts, sample.gkg.tsv (test data)  <- built
  hn/ arxiv/ wikinews/ labs/ gmw/ ...                                             <- not built yet
```

**Built so far:** `rss/` and `gdelt/`. `rss/` runs every 30 minutes over every generic RSS/Atom feed in `config.ts` (Google Alerts, government, labs and the 23 outlet feeds are all entries there for now). The other rows below get their own folder when they are built. Run it with `pnpm collect:news`. `gdelt/` is the same kind of loop: every 15 minutes it downloads the newest GKG file and keeps the articles over the casualty cut (a failed run retries after 5 minutes). Run it with `pnpm collect:gdelt`.

## Feeds

| Collector | Source | From |
|---|---|---|
| `galerts` | About 20 Google Alerts RSS feeds (war, nuclear, pandemic…) | usul (eye-of-sauron duplicate dropped) |
| `gdelt` | GDELT GKG | usul (eye-of-sauron duplicate dropped). **Built** |
| `hn` | Hacker News via Algolia | usul (eye-of-sauron duplicate dropped) |
| `wikinews` | Wikipedia current events | usul (eye-of-sauron duplicate dropped) |
| `labs` | OpenAI, Anthropic, DeepMind | usul (eye-of-sauron duplicate dropped) |
| `gmw` | Guangming Daily military news (scraper) | usul (eye-of-sauron duplicate dropped) |
| `dsca`, `whitehouse`, `globalbiodefense` | Government and biodefense feeds | usul (eye-of-sauron Go and Python duplicates dropped) |
| `arxiv` | cs.AI, cs.LG, cs.CL, cs.CV, stat.ML | usul only |
| `rss` | 23 feeds: tech/AI, India, Russia | usul only |
| `cnn` | CNN RSS | **port from** eye-of-sauron `server/sources/potpourri/cnn` |
| `xai` | xAI announcements | **port from** eye-of-sauron `server/sources/labs/xai` |

## Changes from the originals

- **The GDELT casualty threshold stays.** One GKG file holds thousands of articles every 15 minutes, so `gdelt/` keeps only those with more than 100 killed or more than 1,000 wounded, as usul and eye-of-sauron did. This is the one exception to rule 1 of the [collector contract](../README.md#the-collector-contract), chosen in [docs/designs/news-parity.md](../../docs/designs/news-parity.md). GDELT often parses a year or a road number as a count (11 of 26 hits in one real file had "killed" between 1900 and 2030), so `analyze/` has to cope with false hits.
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

- **Now:** usul's `sources0x002`. [../sync](../sync/) copies its news rows into `news_articles`.
- **Target:** write directly to `news_articles`, with `origin` set to the collector name (`gdelt`, `hn`, `rss:<feed>`, …).

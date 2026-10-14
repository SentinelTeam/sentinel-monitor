# anthropic

Collects the posts Anthropic publishes on its own site: [news](https://www.anthropic.com/news), [research](https://www.anthropic.com/research) and [engineering](https://www.anthropic.com/engineering). The site has no RSS feed, so the collector uses its sitemap.

## Description

Every 3 hours it downloads `https://www.anthropic.com/sitemap.xml`, which lists every page with the date it was last modified. It looks at the posts of the three sections that were modified in the last 14 days and that it does not have yet, reads each one's page for its title and publish date, and stores the ones published in the last 14 days in `news_articles` with `origin = 'anthropic'`. The article text service then fetches each post's text. It runs as the `anthropic` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:anthropic` (it loops until you stop it with Ctrl-C, and finishes the run in progress first).

usul and eye-of-sauron read an RSS feed for it through `rsshub.app`, which has answered HTTP 403 since 2026-10-03; the site itself has never had one. `robots.txt` allows everything.

Why the sitemap and then the page: the sitemap's date is when a page was *last modified*, not when it was published. The enzyme post of 23 Sept has a sitemap date of 13 Oct (an edit). Each page says both in its `<head>` (`article:published_time` and `article:modified_time`), so the sitemap says where to look and the page says when it came out. The listing at `/news` shows only the 10 newest posts and says nothing about research or engineering.

About 1–2 posts a day. A first run reads about 20 pages (2 seconds apart) and stores 14.

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the sitemap, the sections, the interval, the two 14-day windows, the pause between pages |
| `types.ts` | A sitemap entry, and what a post's page says about itself |
| `fetch.ts` | Downloads the sitemap and the pages, with a pause between requests; a page that fails does not stop the others |
| `transform.ts` | Reads the sitemap (the posts of our sections), picks the ones modified lately, reads a page's `<head>`, and turns a post into a row |
| `main.ts` | The loop. It skips the posts already stored, and remembers in memory the ones it found too old, so an edit of an old post does not make it read again every run |
| `tests/` | The tests, the sitemap of 2026-10-14, and the `<head>` of two posts |

Storing is done by `../_shared/save.ts`; the text is filled in by `../../news_text/`.

## Final row

| Column | Value |
|---|---|
| `external_id` | the path: `news/claude-corps`, `research/distillation-defenses` |
| `url` | `https://www.anthropic.com/<section>/<slug>` |
| `title` | the page's `og:title` |
| `body` | the page's description (one or two sentences) at first, which the text service replaces with the post's text. Some pages have the company's boilerplate as their description ("Anthropic is an AI safety and research company…"): that is dropped, and `body` is empty |
| `published_at` | `article:published_time`, in UTC. Not the sitemap's date |
| `feed_tags` | `anthropic`, `ai`, `lab`, and the section |
| `lang` | `en` |

## Things to know

- **Other sections are not read:** `/legal` (policies), `/events`, `/claude` and `/product` (product pages), `/economic-futures`, `/institute`, `/responsible-scaling-policy` and the rest. Add a section to `config.ts` if you want it. A page without a publish date is skipped anyway.
- **Edits are not new posts.** A post is stored once, by its path. If Anthropic edits one later, nothing changes in the row.
- **A change to the sitemap is an error,** not a quiet day: if none of the three sections is in it, the run fails and says so in the log.
- **The posts of a first run are only the last 14 days.** Older ones (about 440) are not collected.

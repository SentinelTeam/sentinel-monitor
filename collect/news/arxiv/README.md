# arxiv

Collects the newest papers in the AI and machine learning categories of [arXiv](https://arxiv.org/), through its [Atom API](https://info.arxiv.org/help/api/index.html). Needs no key.

## Description

Every 30 minutes it asks for the newest 200 papers in cs.AI, cs.LG, cs.CL, cs.CV and stat.ML (two pages of 100, 3 seconds apart, as arXiv's terms ask) and stores them in `news_articles` with `origin = 'arxiv'`. It runs as the `arxiv` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:arxiv` (it loops until you stop it with Ctrl-C, and finishes the run in progress first).

usul read the newest 50; a busy weekday has about 450–700 papers in these categories, and 200 papers covered about 6.7 hours on one busy day, so 200 leaves plenty of room for a missed run. Papers already stored are left alone.

The RSS feeds that arXiv offers (`rss.arxiv.org/rss/<categories>`) are not used: on 2026-10-13 they returned no items.

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the categories, the interval, how many papers a run reads |
| `fetch.ts` | Builds the query, reads the pages, parses the Atom (with `rss-parser`, plus arXiv's own fields: authors, categories, primary category) |
| `transform.ts` | Turns an entry into a `news_articles` row |
| `main.ts` | The loop: fetch, transform, store, wait |
| `tests/` | The tests, and `sample.atom.xml`: real entries from 2026-10-13 |

Storing is done by `../_shared/save.ts`.

## Final row

| Column | Value |
|---|---|
| `external_id` | the paper's arXiv id without the version (`2610.13948`), so a new version of a paper is not a new row |
| `url` | `https://arxiv.org/abs/<id>` |
| `title` | the paper's title |
| `body` | the abstract, as plain text (LaTeX is left as written) |
| `author` | the first three authors, then `et al.` |
| `published_at` | the date of the paper's first version, in UTC |
| `feed_tags` | `arxiv`, then the categories: the primary one first |
| `lang` | `en` |
| `text_status` | `kept`, already set. The abstract is all the text there is (the paper itself is a PDF), so the article text service is told not to look: otherwise it would fetch about 500 `arxiv.org` pages a day that give back the same abstract |

## Things to know

- **The categories include cross-lists.** A paper whose primary category is `math.OC` or `cs.RO` shows up when it is also listed in one of the five categories. `feed_tags` has the primary category first, so it can be told apart later.
- **No popularity signal.** arXiv has no points or comments, so there is nothing to cut on here (HN's cut is 10 points). Everything goes to analysis, and stage 1 does the filtering. Whether its prompt, written for news, fits papers is open: see "Check after deploy" below.

## Check after deploy

*Review note, 2026-10-13: delete once reviewed.* About 500 papers a day will reach stage 1. After a few days, look at how stage 1 scores the `arxiv` rows (pass rate, and a sample of what passed and what didn't). If it passes too many borderline papers or misses good ones, the next step is a short paragraph in the triage prompt (`triage.v2`) on what counts for a paper: frontier capabilities, safety and evaluation findings, misuse, bio and cyber uplift.

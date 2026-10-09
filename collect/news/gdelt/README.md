# gdelt

Collects news articles about mass casualties from [GDELT](https://www.gdeltproject.org/), a project that reads news from all over the world and publishes what it finds.

## Description

Every 15 minutes GDELT publishes a file (the Global Knowledge Graph, "GKG") listing every article it saw in that period. This collector downloads the newest file, keeps the articles that mention more than 100 killed or more than 1,000 wounded, and stores them in `news_articles` with `origin = 'gdelt'`.

It needs no API key. It runs as the `gdelt` service in `deploy/docker-compose.yml`, or by hand with `pnpm collect:gdelt` (it loops until you stop it with Ctrl-C, and finishes the run in progress first).

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the polling interval, the casualty thresholds, how old an article may be, and the hosts to skip |
| `types.ts` | What the GKG file looks like: which of its 27 columns we read, and the shapes we parse them into |
| `fetch.ts` | Finds the newest file through GDELT's `lastupdate.txt`, downloads the zip and returns its text |
| `transform.ts` | Reads each line, applies the casualty cut, and turns the article into a `news_articles` row |
| `main.ts` | The loop: fetch, transform, store, wait |
| `tests/` | The tests, and `sample.gkg.tsv`: five real lines from a GKG file |

Storing is done by `../_shared/save.ts`, which every news collector uses.

## Final row

| Column | Value |
|---|---|
| `external_id` | a hash of the article's clean URL |
| `url`, `title` | the article's URL, and the page title GDELT found (a placeholder when there isn't one) |
| `body` | only the text `GDELT GKG counts: N killed, M wounded` |
| `published_at` | when GDELT saw the article, in UTC |
| `feed_tags` | `gdelt`, `casualties` |
| `author`, `lang` | empty: GDELT doesn't give them |

GDELT gives no article text, so the `body` is only the counts. `news_articles` has no columns for the numbers, which is why they are written into the text.

## Casualty cut

One file holds about 1,500 articles, so storing all of them would be too much. This keeps only articles over the thresholds in `config.ts`.

The cut lets in many wrong ones, because GDELT counts any number next to a word like "kill":
- A volleyball article (in `tests/sample.gkg.tsv`) has `KILL#157`: that is kills in the game.
- In one file, 11 of the 26 articles that passed had a "killed" number between 1900 and 2030, which means a year.

## Where it downloads from, and why it waits

`fetch.ts` reads `lastupdate.txt` from GDELT to learn the newest file, waits 30 seconds, and then downloads the file from two places in turn:

1. `https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/<file>`: Google's address for GDELT's bucket.
2. `https://data.gdeltproject.org/gdeltv2/<file>`: GDELT's own address, used only if the first fails.

When the second one is used, the log says so (`GDELT: used the gdelt address after: google HTTP 404`).

**Why not GDELT's own address first.** On 2026-10-07 our first server runs got `HTTP 404` for GKG files that exist. From the server, two of four consecutive files returned 404 on `data.gdeltproject.org`, while from another machine all four returned 200; a plain `curl` on the host and inside a container gave the same 404, so it was not our code or Docker. GDELT answers a missing file with `cache-control: public, max-age=3600`, so a cache can remember a 404 for an hour, and it ignores the query string. A file is listed in `lastupdate.txt` a little before it can be read everywhere, so a request in that gap, from anyone in the same region, can leave a cached 404 for a file that exists. The Google address does not cache a 404 (`private, max-age=0`) and returned 200 from our server for the files that were 404 on GDELT's.

**Why it still waits.** The older tools (usul and eye-of-sauron) wait the same 30 seconds. It lowers the chance that this collector is the one that asks too early. On its own it is not enough: a file whose 404 was already cached by someone else's request stays 404 on GDELT's address, which is what we saw after adding the wait.

**The risk of the first address.** It is not an address GDELT advertises: it reads their storage bucket directly. If GDELT moved its files, that route could stop working before theirs does, which is why GDELT's own address stays as the fallback.

## Running the tests

From the repo root:

```bash
pnpm exec vitest run --project unit collect/news/gdelt
```

## Checking it works

After a couple of cycles, in the database:

```sql
SELECT count(*), max(collected_at) FROM news_articles WHERE origin = 'gdelt';
SELECT title, url, body, published_at FROM news_articles WHERE origin = 'gdelt' ORDER BY id DESC LIMIT 10;
```

The count should grow every 15 minutes (the file I checked gave 26 articles), and `max(collected_at)` should keep moving. If it stops, look at the service's logs: a failed run is logged as `GDELT run failed` and retried after 5 minutes.

## Known limits

- The numbers `killed` and `wounded` are only text in `body`, so nothing can query them directly.
- Some articles have no page title, and get a placeholder.
- The thresholds and the list of hosts to skip came from the older tool (usul) and have not been tuned.
- **There is no article text.** GDELT publishes metadata about articles, not the articles, so `body` is only the counts line and `analyze/` triages these items on the title alone. eye-of-sauron downloads each article (a readability service, then `lynx`) and has an LLM summarize it before saving. A service that fetches the text for every news row that lacks it is an open, urgent item: see [status.md](../../../docs/status.md).

## Backfill

The live collector reads only the newest file. GDELT publishes one GKG file every 15 minutes (96 a day) and keeps them for years, so the past days can be loaded with the same filter and the same store:

```bash
pnpm collect:gdelt:backfill                                   # the last 7 days
pnpm collect:gdelt:backfill -- --from 2026-10-08 --to 2026-10-09   # one day (UTC dates, `to` not included)
pnpm collect:gdelt:backfill -- --days 7 --concurrency 4       # files downloaded at once (default 4, up to 16)
```

It writes to the database in `.env` and prints which one first. It refuses `defaultdb`. It only inserts, and rows have the same unique key as the live ones, so running it twice (or over days the live collector already covered) adds nothing new. A file that is not on GDELT's servers is counted as missing, not as an error; a file that fails is retried twice and then listed ("failed": run it again). The rows start as `text_status = 'pending'`, so [the text service](../../news_text/README.md) fetches their article text and analysis waits for it.

**Measured on 2026-10-09** (from a laptop): a file is about 4.5 MB and takes 1.5 s to download, 0.2 s to unzip and 0.04 s to parse; about 14 articles per file pass the casualty cut. One day (96 files, 4 at a time) took 0.8 minutes and gave 1,271 articles; 7 days should take about 6 minutes and give about 9,000. Anything published more than 7 days before it is analyzed is skipped as stale ([analyze/README.md](../../../analyze/README.md)), so more than 7 days is not useful unless that limit changes.

**Quality:** the casualty cut lets in false hits (a flu-shot story with "200 killed", a number read from a year). The backfill inherits that; analysis throws those out, but each one costs a page fetch and a stage 1 call.

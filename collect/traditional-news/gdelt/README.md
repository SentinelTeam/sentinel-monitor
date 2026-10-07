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

## Running the tests

From the repo root:

```bash
pnpm exec vitest run --project unit collect/traditional-news/gdelt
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

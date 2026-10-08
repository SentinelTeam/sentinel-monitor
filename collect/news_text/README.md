# Article text service

Several news sources give no article text: GDELT's `body` is a counts line, Google Alerts and Wikipedia are empty, and RSS gives short snippets. This service fills `news_articles.body` with the article's text, so analysis reads the article and not only the title.

Run: `pnpm collect:text` (compose service `text`). Settings: [config.ts](config.ts).

## How it works

1. Collectors insert rows with `text_status = 'pending'` (the column default).
2. The service takes the oldest pending rows, 40 at a time, 8 pages in parallel.
3. A row whose body is already long (1,500+ characters) is marked `kept`. Otherwise the page is downloaded ([fetch.ts](fetch.ts)) and the article is cut out of it with Mozilla's Readability, the code behind Firefox's reader view ([extract.ts](extract.ts)).
4. The text replaces the body and the row becomes `fetched`. For GDELT the casualty-count line stays as the first line. If the page can't be read, or gives under 400 characters (cookie wall, paywall stub, error page), the row becomes `failed` and keeps the snippet it had. Rules: [decide.ts](decide.ts).
5. In every case `text_ready_at` is set. **Analysis does not read a news row while it is `pending`**, and counts the row from `text_ready_at`, not from `collected_at` ([analyze/items.ts](../../analyze/items.ts)).

## Things to know

- If the service is stopped, news rows pile up as `pending` and analysis does not see them (Reddit and Twitter are not affected). Check with `SELECT count(*) FROM news_articles WHERE text_status = 'pending'`.
- `failed` is final: nothing retries it. A timeout counts the same as a paywall. Look at the log lines `failed <origin> #<id>: <reason>`.
- Only public http(s) addresses are fetched (a feed must not point the service at our own network).
- Not done: one request at a time per site (8 pages at once rarely hit the same site), `robots.txt`, a retry for timeouts, JavaScript-only pages, PDFs.
- Rows collected before this existed (migration `0001`) are marked `kept` and never fetched.

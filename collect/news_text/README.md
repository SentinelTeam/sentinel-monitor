# Article text service

Several news sources give no article text: GDELT's `body` is a counts line, Google Alerts and Wikipedia are empty, and RSS gives short snippets. This service fills `news_articles.body` with the article's text, so analysis reads the article and not only the title.

Run: `pnpm collect:text` (compose service `text`). Settings: [config.ts](config.ts).

## How it works

1. Collectors insert rows with `text_status = 'pending'` (the column default).
2. The service takes the oldest pending rows, 40 at a time, 8 pages in parallel.
3. A row whose body is already long (1,500+ characters) is marked `kept`. Otherwise [article.ts](article.ts) gets the text, by the same steps as eye-of-sauron (`server/lib/readability/readability.go`):
   1. `reuters.com` is read through `neuters.de` and `x.com` through `nitter.net` ([fetch.ts](fetch.ts)).
   2. The page is downloaded with a browser User-Agent and the article is cut out with Mozilla's Readability, the code behind Firefox's reader view ([extract.ts](extract.ts)). Under 200 characters is not an article.
   3. Otherwise `lynx -dump -nolist` ([lynx.ts](lynx.ts)): on the page we already downloaded, or, if the download failed (403, timeout), on the address, so lynx makes its own request.
4. The text replaces the body and the row becomes `fetched`. For GDELT the casualty-count line stays as the first line. If neither reader gives 400+ characters the row becomes `failed` and keeps its snippet. Rules: [decide.ts](decide.ts).
5. In every case `text_ready_at` is set. **Analysis does not read a news row while it is `pending`**, and counts the row from `text_ready_at`, not from `collected_at` ([analyze/items.ts](../../analyze/items.ts)).

## Where it differs from eye-of-sauron

| eye-of-sauron | here | Why |
|---|---|---|
| Readability on Nuño's private service (`trastos.nunosempere.com`) | Readability in this process | Nothing to depend on or to keep up |
| Sends YouTube, Facebook etc. to lynx | Not requested: `failed` with "video or social page" | On 2026-10-08 these were 7 of 11 failures we looked at; lynx can't read them either |
| Accepts 50 characters of lynx output | Needs 400 | 50 characters is a menu or a cookie banner |
| Last resort: the page's HTML with scripts removed | None | An LLM can read HTML, triage here is cheaper on the snippet |
| Drops the item when there is no text | Keeps the row with its snippet | Triage still sees the title |
| Go's default User-Agent | A browser's | Fewer 403s |
| Failure reason only in the log of the failed step | One line with every reason: `failed galerts #1: HTTP 403; lynx: text too short` | Easier to see what to improve |

## Things to know

- `lynx` is installed in the image ([deploy/Dockerfile](../../deploy/Dockerfile)). Without it, every lynx step fails with "lynx is not installed" and only Readability works.
- lynx follows redirects itself, so a page that redirects to a private address is not stopped there (it is for the Readability download).

- If the service is stopped, news rows pile up as `pending` and analysis does not see them (Reddit and Twitter are not affected). Check with `SELECT count(*) FROM news_articles WHERE text_status = 'pending'`.
- `failed` is final: nothing retries it. A timeout counts the same as a paywall. Look at the log lines `failed <origin> #<id>: <reason>`.
- Only public http(s) addresses are fetched (a feed must not point the service at our own network).
- Not done: one request at a time per site (8 pages at once rarely hit the same site), `robots.txt`, a retry for timeouts, JavaScript-only pages, PDFs.
- Rows collected before this existed (migration `0001`) are marked `kept` and never fetched.
- A pass that takes more than 10 minutes makes the service exit so Docker restarts it (`exitIfHung`). It exists because on 2026-10-09 the service logged one failed query and then never did anything again: a database connection had died without the client noticing, and the next query waited for ever. The shared database client now also has timeouts (`store/db.ts`) so a dead connection is replaced.

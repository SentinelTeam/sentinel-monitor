# chan

Collects 4chan: every post of the threads that the boards archive, read once each, after the thread has died. Stores them in `chan_posts`, and writes down in `chan_threads` which threads it has handled. Reads 4chan's public JSON API; needs no key.

**State:** the archive pass (this README) is built and tested. The **live tier** (following threads while they are alive) and the **analysis** of the posts are not built yet; see "What comes next".

## Description

Every 30 minutes, for each of the seven boards (`/g/`, `/biz/`, `/his/`, `/k/`, `/int/`, `/news/`, `/sci/`):

1. Ask for `/<board>/archive.json`, the list of threads the board has archived lately, with `If-Modified-Since` (a 304 means nothing was archived since the last pass).
2. Look each thread up in `chan_threads`. Read the ones that are not there, oldest first, one request each: `/<board>/thread/<no>.json` returns the whole thread.
3. Store all its posts in `chan_posts` and the thread in `chan_threads` as `fetched`, in one transaction: both or neither.

It runs as the `chan` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:chan` (it loops until you stop it with Ctrl-C, and finishes the pass in progress first). **It needs migrations `0005_chan_threads` and `0006_chan_posts_post_no` applied first.**

An archived thread is closed (`archived: 1, closed: 1`): it cannot get new replies, so it is read once and never again. That is the design dredge4us's README wanted ("fetch each thread once near end-of-life") and never built; its code re-fetched every changed thread every 20 seconds.

## Forward only

The first time the collector sees a board, its archive list is history (about 8,500 threads across the seven boards on 2026-10-15). Those threads are written to `chan_threads` as `baseline` and not read. Only threads that appear in the list after that are collected. This lives in the database, not in memory, so a restart does not start reading history. A board counts as "seen" once any of its threads is in `chan_threads`.

| `chan_threads.status` | Meaning |
|---|---|
| `fetched` | the whole thread was read and its posts stored |
| `gone` | 4chan listed it as archived but answered 404 for it (deleted or pruned before we asked); not asked again |
| `baseline` | in the board's archive list when we first saw the board; skipped on purpose |

A thread that fails (a network error, a 5xx after three tries) is not written down, so the next pass tries it again. After five failures in a row on one board, that board is dropped for the pass.

## Rates and limits

- 4chan allows **one request per second for the whole API**, not per board. All requests go through one limiter (`ratelimit.ts`) with a 1.1 s gap.
- At most 600 threads are read in a pass (about 11 minutes); the rest wait for the next one.
- A pass that takes longer than 45 minutes makes the process exit, and Docker restarts it (`exitIfHung`, the watchdog of the other loops).
- Every request has a 30 s timeout and a user agent, and is tried again after a 429, a 5xx or a network error (5 s, 10 s, or the server's `Retry-After`).

## Files

| File | What it's for |
|---|---|
| `config.ts` | The boards, the intervals, the caps, the retries |
| `types.ts` | A post as we keep it: only `no`, `resto`, `time`, `sub` and `com` |
| `ratelimit.ts` | One request a second for the whole process |
| `client.ts` | `getArchive(board)` and `getThread(board, no)`: limiter, timeout, user agent, retries, 304 and 404 |
| `transform.ts` | Reads a thread's JSON into posts (dropping everything but the five fields) and posts into `chan_posts` rows; turns the HTML of a comment into plain text |
| `store.ts` | The database side: `hasBoard`, `known`, `markBaseline`, `saveThread` (posts and ledger row in one transaction), `markGone` |
| `collect.ts` | One archive pass. The client, the store and the clock come in as arguments, so a test can play 4chan |
| `main.ts` | The loop: a pass, a wait |
| `tests/` | The tests, six real threads and one real `archive.json`. `store.int.test.ts` runs against the test database (`pnpm test:db`, then `pnpm test:integration`) |

## Final row

| Column | Value |
|---|---|
| `external_id` | `<board>/<post number>`, for example `g/110033045` |
| `url` | the post in its thread: `https://boards.4chan.org/g/thread/110033045#p110033089` |
| `body` | the comment as plain text (see below); null for a post that is only a picture |
| `author` | **always null** |
| `published_at` | the post's time, in UTC |
| `board`, `thread_no`, `is_op` | the board, the number of the thread's first post, and whether this is that post |
| `post_no` | the post's number on its board, as a number (`external_id` has it as text). With the index on `(board, thread_no, post_no)` it answers "what is the newest post we have of this thread" without reading the posts |
| `thread_subject` | the thread's subject (the first post's), on every row of the thread; null when it has none |

**Plain text only.** The comment's HTML is turned into text and the HTML is not kept: `<br>` becomes a line break, `<wbr>` is removed with no space (it sits inside long links), greentext and quote links keep the text they show (`>text`, `>>110033045`), and entities are decoded after the tags are removed, so something a poster typed as `<b>` stays text. The raw HTML can't be recovered from the table.

## Anonymity

4chan's JSON has the poster's name and tripcode, a country flag on some boards, and the file's name and hash. None of it is stored. `transform.ts` is where that is guaranteed: a post is parsed into only five fields, so nothing else exists in the next step. A test on real threads that have flags and a tripcode checks that no row carries them.

## Things to know

- **A thread is read only after it dies.** The delay is how long it takes 4chan to archive it: about an hour on a fast board, many hours on `/g/` (a median live thread is about 9 hours old), days on `/news/` and `/sci/`.
- **Some threads are never archived.** A thread deleted by a moderator, or pruned without an archive, answers 404 and is written down as `gone`; its posts are lost. That is the main gap, and the live tier is meant to close it.
- **Stored posts are what 4chan had at the time.** A post a moderator deletes later stays in our table.
- **An unreadable thread** (4chan sends something that is not a thread) fails on every pass until it falls off the archive list. The log says which.
- **Volume:** about 41,000 posts a day on these boards, measured on 2026-10-15 from the post numbers (`/int/` 25,000, `/g/` 8,400, `/biz/` 3,000, `/k/` 2,700, `/his/` 1,700, `/sci/` 600, `/news/` 200). The fetches are about 1,000 to 3,000 requests a day.
- **Not analyzed.** Nothing reads `chan_posts` yet; no analysis step knows the kind.

## What comes next

1. **The live tier** (planned): poll each board's catalog every ~2.5 minutes, fetch the threads that are new or changed, and insert their new posts as they appear. It would not touch `chan_threads`, so the archive pass still reads every thread once at the end and fills any gap. A measurement on 2026-10-15 (two catalog snapshots 2.7 minutes apart) found about 45 changed threads in that time over the seven boards, which would cost about a third of the request budget.
2. **Monitoring** hot threads, on top of the data.
3. **Analysis**, Reddit-style: the opening post as the item, the replies as context. It needs a new item kind in the analysis queue (`analyze/items.ts` and the `analyzable_items` table).

## Check after deploy

*Review note, 2026-10-15: delete once reviewed.* The first pass after deploy should print `8,4xx skipped as history · 0 threads read`. The one after should print a handful of threads (the ones archived in between). Then, in the database: `SELECT board, status, count(*) FROM chan_threads GROUP BY 1,2` (mostly `baseline`, growing `fetched`) and `SELECT board, count(*) FROM chan_posts GROUP BY 1`.

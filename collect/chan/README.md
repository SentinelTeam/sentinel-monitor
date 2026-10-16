# chan

Collects 4chan: every post of the seven boards, in two tiers that run in one process. The **live tier** follows threads while they are alive and stores new posts within minutes. The **archive pass** reads every thread once more when 4chan archives it, whole, and fills any gap. Posts go to `chan_posts`; `chan_threads` records which threads the archive pass has handled. Reads 4chan's public JSON API; needs no key.

**State:** both tiers are built and tested. The **analysis** of the posts is built but **off** (`ANALYSIS_CHAN`, see [designs/analysis-chan.md](../../docs/designs/analysis-chan.md)); the **monitoring** of hot threads is not built; see "What comes next".

## Description

### The archive pass

Every 30 minutes, for each of the seven boards (`/g/`, `/biz/`, `/his/`, `/k/`, `/int/`, `/news/`, `/sci/`):

1. Ask for `/<board>/archive.json`, the list of threads the board has archived lately, with `If-Modified-Since` (a 304 means nothing was archived since the last pass).
2. Look each thread up in `chan_threads`. Read the ones that are not there, oldest first, one request each: `/<board>/thread/<no>.json` returns the whole thread.
3. Store all its posts in `chan_posts` and the thread in `chan_threads` as `fetched`, in one transaction: both or neither.

### The live tier

Every 2.5 minutes, for each board, ask for `/<board>/catalog.json` (every thread alive on it, with `If-Modified-Since`; a 304 skips the board). For each live thread, compare **the newest post number the catalog shows** (the last of its `last_replies`, or the thread's own number) with **the newest post number we have stored** for it (`chan_posts`, by the index on `(board, thread_no, post_no)`). If the catalog's is higher, or we have nothing of the thread, read it and store the posts we do not have. Threads with the most recent activity go first; at most 200 are read in a cycle.

The decision keeps no memory, which is why it is built this way:
- **A restart costs nothing.** It does not start a sweep of every live thread again: what is stored says what is missing.
- **A read that failed is tried again** in the next cycle, with no bookkeeping.
- **A deleted post cannot hide a new one.** Comparing counts of replies would: after a deletion the count is lower than before, so a new reply would not show.

It writes nothing to `chan_threads`, so the archive pass still reads each thread once when it is archived, and a post missed live is stored then (the insert ignores posts already stored). That is one extra request per thread.

### Both

They run in **one process, sharing one rate limiter**, because 4chan's one request a second is for the whole API: two services would each have a limiter and send twice as many. When both want to go, they take turns; the live tier is not given priority.

It runs as the `chan` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:chan` (it loops until you stop it with Ctrl-C; a step in progress stops before its next thread, with every thread already read saved, so stopping takes seconds and not the minutes a pass can take). **It needs migrations `0005_chan_threads` and `0006_chan_posts_post_no` applied first.**

An archived thread is closed (`archived: 1, closed: 1`): it cannot get new replies, so it is read once and never again. That is the design dredge4us's README wanted ("fetch each thread once near end-of-life") and never built; its code re-fetched every changed thread every 20 seconds.

## Forward only

**The archive pass.** The first time the collector sees a board, its archive list is history (about 8,500 threads across the seven boards on 2026-10-15). Those threads are written to `chan_threads` as `baseline` and not read. Only threads that appear in the list after that are collected. This lives in the database, not in memory, so a restart does not start reading history. A board counts as "seen" once any of its threads is in `chan_threads`.

**The live tier is not history, but its first sweep is large.** It reads every thread alive when it first runs, whole, including the old posts of long-lived ones (a /news/ thread can be weeks old; /k/'s oldest live thread was 70 days old on 2026-10-15). That is about 1,100 threads and 53,000 posts on the seven boards, about a day and a third of the usual volume, spread over a few cycles (the cap is 200 threads a cycle). The live threads are the present of these boards, and the archive history (about 500,000 posts) is not read.

| `chan_threads.status` | Meaning |
|---|---|
| `fetched` | the whole thread was read and its posts stored |
| `gone` | 4chan listed it as archived but answered 404 for it (deleted or pruned before we asked); not asked again |
| `baseline` | in the board's archive list when we first saw the board; skipped on purpose |

A thread that fails (a network error, a 5xx after three tries) is not written down, so the next pass tries it again. After five failures in a row on one board, that board is dropped for the pass.

## Rates and limits

- 4chan allows **one request per second for the whole API**, not per board. All requests go through one limiter (`ratelimit.ts`) with a 1.1 s gap.
- At most 600 threads are read in an archive pass (about 11 minutes) and 200 in a live cycle (about 4 minutes); the rest wait for the next one.
- **Budget:** at one request per 1.1 s the day has about 78,000 requests. A measurement on 2026-10-15 (two catalog snapshots 2.7 minutes apart) found 45 changed threads in that time over the seven boards, so the live tier needs about 17 reads and 3 catalog requests a minute: roughly 29,000 a day, plus the archive pass's 1,000 to 3,000.
- A step that takes longer than 45 minutes (archive) or 15 (live) makes the process exit, and Docker restarts it (`exitIfHung`, the watchdog of the other loops).
- Every request has a 30 s timeout and a user agent, and is tried again after a 429, a 5xx or a network error (5 s, 10 s, or the server's `Retry-After`).

## Files

| File | What it's for |
|---|---|
| `config.ts` | The boards, the intervals of both tiers, the caps, the retries |
| `types.ts` | A post as we keep it (only `no`, `resto`, `time`, `sub` and `com`) and a live thread as the catalog shows it (`no`, `replies`, `lastModified`, `newestNo`, `sticky`) |
| `ratelimit.ts` | One request a second for the whole process |
| `client.ts` | `getArchive(board)`, `getCatalog(board)` and `getThread(board, no)`: limiter, timeout, user agent, retries, 304 and 404 |
| `transform.ts` | Reads a thread's JSON into posts (dropping everything but the five fields), a catalog into live threads (five fields of each), and posts into `chan_posts` rows; turns the HTML of a comment into plain text |
| `store.ts` | The database side. Archive pass: `hasBoard`, `known`, `markBaseline`, `saveThread` (posts and ledger row in one transaction), `markGone`. Live tier: `newestPostNos` (the newest post of each thread) and `savePosts` (posts only) |
| `collect.ts` | One archive pass. The client, the store and the clock come in as arguments, so a test can play 4chan |
| `live.ts` | One live cycle, built the same way |
| `main.ts` | The two loops, one process, one limiter |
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

- **The live tier sees a post within minutes, the archive pass only after the thread dies** (about an hour on a fast board, many hours on `/g/`, days on `/news/` and `/sci/`).
- **Some threads are never archived.** A thread deleted by a moderator, or pruned without an archive, answers 404 and is written down as `gone` by the archive pass, and its posts from then on are lost. The live tier has them up to its last read, at most a few minutes before the end. That is why it exists.
- **A thread that dies between two cycles** (on a fast board like `/int/` this happens) is a 404 for the live tier: counted as `gone`, nothing stored.
- **The same posts are read twice** (live, then the archive pass), which costs one request per thread and is what makes the data complete.
- **Stored posts are what 4chan had at the time.** A post a moderator deletes later stays in our table.
- **An unreadable thread** (4chan sends something that is not a thread) fails on every pass until it falls off the archive list. The log says which.
- **Volume:** about 41,000 posts a day on these boards, measured on 2026-10-15 from the post numbers (`/int/` 25,000, `/g/` 8,400, `/biz/` 3,000, `/k/` 2,700, `/his/` 1,700, `/sci/` 600, `/news/` 200). The fetches are about 1,000 to 3,000 requests a day.
- **Analyzed only when switched on.** The analysis reads `chan_posts` (every post, first or reply, as an item of its own, a reply with its thread as context) only with `ANALYSIS_CHAN=on` in the server's `.env`. Off by default.

## What comes next

1. **Monitoring** hot threads, on top of the data: something that notices a thread that grows fast or matches a rule, and says so. Not designed yet: it needs a rule for "interesting" and somewhere to send it.
2. **Analysis** is built (2026-10-16, off by default): every post is an item, judged as it arrives, a reply with its thread and the post it answers as context. What is left is trying the prompts on the real model, turning it on and reading what comes out.

## Check after deploy

*Review note, 2026-10-15: delete once reviewed.* The first archive line should say `8,4xx skipped as history · 0 threads read`, and the next ones a handful of threads (those archived in between). The live lines should show reads of 200 threads for the first ~6 cycles (the first sweep, about 1,100 threads), and then 10 to 60 a cycle. Then, in the database: `SELECT board, status, count(*) FROM chan_threads GROUP BY 1,2` (mostly `baseline`, growing `fetched`) and `SELECT board, count(*), max(published_at) FROM chan_posts GROUP BY 1` (the newest post of each board should be minutes old).

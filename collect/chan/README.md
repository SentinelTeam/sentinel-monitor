# chan

Collects 4chan threads, once each, when 4chan archives them, and stores every post in `chan_posts`. Reads 4chan's public JSON API; needs no key.

**State of this folder:** the client and the post reader are here and tested; the loop that uses them, the service and the rest of this README come in the next commit.

## What is here

| File | What it's for |
|---|---|
| `config.ts` | The boards (g, biz, his, k, int, news, sci), the 1.1 s gap between requests, the timeout and the retries |
| `types.ts` | A post as we keep it: only `no`, `resto`, `time`, `sub` and `com` |
| `ratelimit.ts` | One request a second for the whole process: 4chan's rule is global, not per board |
| `client.ts` | `getArchive(board)` (the ids of the threads the board archived lately, with `If-Modified-Since`) and `getThread(board, no)`. Every request waits for the limiter, has a timeout and a user agent, and is tried again after a 429 or a 5xx |
| `transform.ts` | Reads a thread's JSON into posts (dropping everything but the five fields) and posts into `chan_posts` rows; turns the HTML of a comment into plain text |
| `tests/` | The tests, and six real threads and one real `archive.json` as 4chan returned them |

## Anonymity

4chan's JSON has the poster's name and tripcode, a country flag on some boards, and the file's name and hash. None of it is stored, and `transform.ts` is where that is guaranteed: a post is parsed into only five fields, so nothing else exists in the next step. `author` is always null. A test checks it on the real threads, which include flags and a tripcode.

## Why threads are read from the archive

An archived 4chan thread is still available in full (`/<board>/thread/<no>.json` answers 200 with `archived: 1`), and `/<board>/archive.json` lists the ones archived lately. So a thread can be read once, whole, after it has died, with one request. dredge4us's README planned this ("fetch each thread once near end-of-life") but never built it: it re-fetched every changed thread every 20 seconds.

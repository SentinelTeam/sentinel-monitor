# Deploy runbook: what is waiting, in order

**Written 2026-10-27.** Everything up to migration `0015` is on the real database. This is the order for what is waiting; the general steps (compose, `.env`, the database) are in [deploy/README.md](../deploy/README.md). Each step says how to check it and how to undo it. Do one step at a time and look before the next.

## 0. Before anything: the credit

The analysis has been stopped since 2026-10-25 14:15 UTC because the OpenRouter account has no credit (checked 2026-10-27: $0.00 left). Nothing below that calls a model can be seen working until it is topped up.

When it is: the queue holds about 945,000 items waiting for stage 1. At the normal rate (about $105 a day: stage 1 $40–50, stage 2 $40–60) draining them costs about $170 on top of the usual day. **Set a cap first**, in the server's `.env`: `ANALYSIS_DAILY_CAP_USD=120`, then `make restart`. Without it nothing stops the first day from costing $270 or more. To skip what nobody will read, mark the old waiting items instead of paying for them (write it down and ask first; it is an update on the real database):

```sql
-- how many are older than 48 hours, to look at first
SELECT count(*) FROM analyzable_items WHERE state = 'pending_1' AND enqueued_at < now() - interval '48 hours';
```

Check in the first hour: `make status` (the queue shrinks, the spend per hour), and the Slack message "OpenRouter credit is fine again".

## 1. The watcher

1. Create a Slack incoming webhook; put `SLACK_WEBHOOK_URL=…` in the server's `.env` (optional: `WATCH_MIN_RUNWAY_DAYS`, `WATCH_SILENCE_MINUTES`).
2. `git pull`, `docker compose -f deploy/docker-compose.yml up -d --build watch`.
3. Check: `make logs s=watch` shows "Watcher started … Slack on". While the credit is empty it should say so in Slack within 5 minutes. If it stays silent, the webhook is wrong (the log shows "Slack answered …").
4. Undo: `docker compose -f deploy/docker-compose.yml stop watch`.

## 2. Migration 0016

A new subreddit status (`sampled`) and a column `pool` on `item_embeddings` (about 30,000 rows; nothing else reads it). It does not touch `analyzable_items`.

1. `DATABASE_URL=<direct connection string> pnpm db:migrate` (the direct string, not the pool's).
2. Check: `SELECT count(*) FROM drizzle.__drizzle_migrations;` is 17; `SELECT pool, count(*) FROM item_embeddings GROUP BY 1;` shows `kept | 29175`.
3. Undo: nothing needs undoing; the column and the status are harmless unused.

## 3. Deploy the code

`git pull`, `docker compose -f deploy/docker-compose.yml up -d --build`. Nothing new turns on by itself: the new behaviour is behind `NOVELTY_UNWATCHED`, `NOVELTY_CHAN` and the sample command. Check `make ps` and `make errors`.

## 4. 4chan in Possibly new (no model)

1. `.env`: `NOVELTY_CHAN=on`; recreate the `novelty` service (`docker compose -f deploy/docker-compose.yml up -d novelty`).
2. The first run embeds the openers of 14 days (about 55,000; an hour or two; about $0.1) and needs the credit.
3. Check: `SELECT pool, count(*) FROM item_embeddings GROUP BY 1;` grows in `chan`; then open `/possibly-new/chan` as an analyst.
4. Undo: remove the line, recreate `novelty`. What is stored stays.

## 5. Unwatched subreddits

1. Look first: `pnpm collect:reddit:sample -- --top 3000` (writes nothing). The top by subscribers is mainstream (`funny`, `askreddit`); consider `--min-subscribers 5000 --max-subscribers 2000000`.
2. `pnpm collect:reddit:sample -- --top 3000 --apply` (with the choice made). About 2 requests a minute are added to the Reddit collector.
3. A day later: `SELECT count(*) FROM reddit_posts p JOIN reddit_subreddits s ON s.id = p.subreddit_id WHERE s.status = 'sampled';` has posts.
4. Then `NOVELTY_UNWATCHED=on`, recreate `novelty`. Look at the scores (`item_embeddings` where `pool = 'unwatched'`) and **choose `NOVELTY_PROMOTE_BELOW` from them** (the share of random posts under it should be a few percent); until it is set nothing goes to stage 1.
5. Undo: remove `NOVELTY_UNWATCHED`; to stop reading a subreddit: `UPDATE reddit_subreddits SET status = 'candidate' WHERE status = 'sampled' AND name = '…';`.

## Not covered here

Rotating the database passwords (status item 9, and one is in the old `.env` line 17), the Google client checks (the encryption of the tokens), the Asks page (never used), migration baseline checks.

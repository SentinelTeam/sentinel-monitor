# Possibly new on 4chan, with no model judging

**Built 2026-10-27 as local commits. Off, not deployed, never run on the real database. The scores on real 4chan text are unseen.**

## Why

4chan is collected (about 44,000 posts a day, boards `int`, `g`, `biz`, `k`, `his`, `sci`, `news`) and analysed, but stage 1 keeps almost nothing of it: of about 340,000 posts judged by 2026-10-26, **66 were kept** (0.02%). "Possibly new" reads kept items only, so it saw next to nothing of 4chan. Asking a model to rate the posts would repeat what stage 1 already does; the owner chose to show them **with no model judging them** (2026-10-27).

## How it works

1. **What is read**: the first post of each thread (subject and text, up to 900 characters) of the last 14 days, whatever stage 1 made of it. Replies are left out. About 4,000 a day; at most 20,000 a day are embedded (`NOVELTY_CHAN_PER_DAY`), about $0.1.
2. **Scored** by the `novelty` worker (`NOVELTY_CHAN=on`) against **the kept items and the earlier thread openers of the last 14 days**. The second pool is the point: 4chan has threads that come back every day ("general" threads), and against kept news alone every one would look new. A thread is new only if it is far from both.
3. **Shown** on `/possibly-new/chan`, for **analysts and above** (not readers, not strangers): the top 1% by novelty of the last 7 days (about 40 a day), most novel first, each with the closest earlier thing. The text is 4chan's own as written, with no summary, which is why the page is not open to anyone like "Possibly new". The API is `GET /possibly-new-chan`.
4. **Pools**: the column `item_embeddings.pool` says whose vector it is: `kept` (a kept item's summary), `unwatched` (a raw post of a sampled subreddit, see [unwatched-subreddits.md](unwatched-subreddits.md)) or `chan`. A raw vector is never the closest earlier item of a kept one, and only a `chan` vector looks at other `chan` ones (migration `0016`).

## Not decided, not built

- **The cut (1%) and the 14 days** are first guesses; look at a week of real scores. The raw-text vector against a kept item's *summary* is not comparable (raw sits farther), which pushes every opener toward "new" against the kept pool; the comparison with earlier openers is raw against raw and is the one that works.
- **No rating means unusual wording passes.** A thread with a new slang term, a name or a copypasta will rank high. The page says so.
- **Replies** (where much of the news appears first) and **`/pol/`** (not collected) are not covered.
- **A kept thread opener**: if stage 2 later keeps an opener already embedded here, it keeps its raw `chan` vector and is not re-embedded from its summary (about 66 items in all so far).
- **Offensive text** appears as written. Analysts only; consider a filter before widening access.

## Rollout

1. `pnpm db:migrate` (0016), deploy `analyze`, `api`, `report`.
2. `NOVELTY_CHAN=on`, recreate `novelty`. The first run embeds 14 days of openers (about 55,000, an hour or two, about $0.1); watch `make logs s=novelty`.
3. Open `/possibly-new/chan` as an analyst; read the top of it.
4. Off: remove the line and recreate the service. What is stored stays.

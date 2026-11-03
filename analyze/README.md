# Analysis

Collected items → a daily report. The design is in [docs/designs/analysis-pipeline.md](../docs/designs/analysis-pipeline.md); the picture in [analysis-pipeline.html](../docs/designs/analysis-pipeline.html).

```
items → enqueue → stage 1 → stage 2 → report
                  cheap     full text   one job a day
```

The **item** is the unit of work. Each item has one row in `analyzable_items` with its state, the output of each stage and the lease of the worker that has it. Nothing hands items from one stage to the next: a stage writes a state, and the next stage's workers look for that state.

## Run

```
pnpm analyze
```

It starts the loops and runs until stopped (`Ctrl-C` or `docker stop`): each loop finishes the batch it holds. On the server it is the `analyze` compose service.

| Setting | Meaning | Default |
|---|---|---|
| `ANALYSIS_DAILY_CAP_USD` | USD spent per UTC day across all LLM calls; workers stop claiming when it is spent. `none` lifts it | 20 |
| `ANALYSIS_CHAN` | `on` queues 4chan posts for analysis (the posts the `chan` collector stores). Off by default, and off again is safe: what is queued is still worked through. Read [designs/analysis-chan.md](../docs/designs/analysis-chan.md) before turning it on | off |
| `ANALYSIS_STAGE1_WORKERS`, `ANALYSIS_STAGE2_WORKERS` | parallel workers per stage; more drain the queue faster and spend faster | 2 and 2 |
| `MODEL_TRIAGE`, `MODEL_REVIEW`, `MODEL_REPORT` | models for stage 1, stage 2 and the report | see [config.ts](config.ts) |
| `ANALYSIS_ANSWER_TRIES` | how many times a stage 1 or stage 2 call asks for an answer that is not usable before giving up (the queue then counts an attempt); 3 brings back the old behaviour | 1 |
| `COMMENT_MAX_AGE_HOURS` | a Reddit comment older than this is skipped (`stale`); 0: no limit. `pnpm analyze:expire-comments` clears the backlog already waiting | 24 |
| `PREFILTER_COMMENTS`, `PREFILTER_COMMENT_MAX_CHARS`, `PREFILTER_AUDIT_EVERY` | the rule that skips short comments under a rejected post: `off` to turn it off; the length limit; ask every n-th anyway (0: none) | on, 100, 50 |
| `OPENROUTER_API_KEY` | the key | none: required |

Thresholds, batch sizes and the number of workers are in `PIPELINE` in [config.ts](config.ts). They are first guesses.

## The loops ([runner.ts](runner.ts))

| Loop | Does | Code |
|---|---|---|
| enqueue | a row for every new item; the rules (deleted, bot, too short, duplicate retweet) mark items `skipped`; news waits for its text ([collect/news_text](../collect/news_text/README.md)) | [steps/enqueue.ts](steps/enqueue.ts) |
| stage 1 (2 workers) | the cheap model: relevant or not, score, desks. Relevant and score ≥ 5 → `pending_2`, else `rejected_1`. **A comment needs score ≥ 8 of its own**, unless its post is in `pending_2`/`ready`/`reported` (`PIPELINE.commentOwnScore`). **A Reddit comment under 100 characters whose post was `rejected_1` is not sent to the model at all**: it ends `skipped` (reason `post-rejected-short`), except every 50th, which is asked as an audit (`PIPELINE.commentPrefilter`, [lib/prefilter.ts](lib/prefilter.ts); `PREFILTER_COMMENTS=off` turns it off; [design](../docs/designs/comment-prefilter.md)) | [steps/stage1.ts](steps/stage1.ts) |
| stage 2 (2 workers) | a stronger model reads the full text: summary and importance. Importance ≥ 6 → `ready`, else `rejected_2` | [steps/stage2.ts](steps/stage2.ts) |
| report | one report a day: groups the `ready` items by desk, writes the sections and the top, stores it in `digests` and marks the items `reported`, in one transaction | [steps/report.ts](steps/report.ts) |
| weekly | once a week (Friday after 23:00 UTC): groups the points of the 7 daily reports that end on that Friday's report into storylines per desk and writes the top; stores it in `weekly_digests`. Reads digests, not items | [steps/weekly.ts](steps/weekly.ts) |
| status | logs how many items are in each state every 5 minutes | |

Prompts: [prompts/](prompts/). Queue and failure rules: [lib/queue.ts](lib/queue.ts).

## The queue

- **Claim:** a worker takes a batch with `FOR UPDATE SKIP LOCKED` and a lease (5 minutes), newest first, one kind of item at a time, by value: news, then tweets, then Reddit posts, then 4chan posts, then comments (`PIPELINE.kindPriority`). No session locks: the server's connection pooler does not support them.
- **Write:** only if the worker still owns the item, so a worker that was too slow cannot overwrite.
- **A crash** costs nothing: the lease expires and another worker takes the item.
- **The provider failing** (429, 5xx, timeout, no credit): the items are given back and wait 30 s; nothing is counted. **A bad answer** (not JSON, wrong shape, an item skipped) counts an attempt; the third marks the item `failed` with `last_error`. Stage 1 and stage 2 ask the model once per attempt (`ANALYSIS_ANSWER_TRIES`, default 1), so a bad item is paid for 3 times; before 2026-11-02 the call itself also retried a bad answer 3 times, up to 9 paid calls per item. The reports and the other jobs still retry a bad answer 3 times inside the call. A `failed` item stays failed until someone resets it:

```sql
UPDATE analyzable_items SET state = 'pending_1', attempts = 0, last_error = NULL, lease_expires_at = NULL
WHERE state = 'failed';   -- or 'pending_2', if it failed in stage 2: check score_1 first
```

## The report

Runs once per day, after 06:00 UTC (`PIPELINE.reportHourUtc`), over the items **published** in the day that just ended (06:00 to 06:00 UTC) that passed stage 2. It does not take every `ready` item: with a backlog or a backfill, `ready` holds items from many days, and each day gets its own report (`pnpm analyze:report -- --date …`). An item that becomes ready after its day's report was made is in the next regeneration of that day, not in a later day's report. It waits for items enqueued before the day's end to finish stages 1 and 2, for up to two hours. A provider failure saves nothing: the items stay `ready` and the next attempt (a minute later) makes the report. If the model gives an unusable answer for a desk, that desk lists one point per item; for the summary, the report has none. Every item the model leaves out still gets its own point.

### Making a report by hand, or for a past day

```bash
pnpm analyze:report                                   # the report of the day that last ended, now, without waiting for the hour or the backlog
pnpm analyze:report -- --date 2026-10-08              # the report of that day: items published from 06:00 UTC the day before to 06:00 UTC that date
pnpm analyze:report -- --from 2026-10-03 --to 2026-10-08   # one for each day
# on the server: docker compose -f deploy/docker-compose.yml exec analyze pnpm -s analyze:report -- --date 2026-10-08
```

A report for a past day is made from the items **published** in its window that passed stage 2, so it is only as full as the analysis of that day: the oldest part of the backlog is analyzed last, and anything published more than 7 days ago is skipped as stale. It is stored as one more row for that date (the reading pages show the newest), and items an earlier report already has keep their first report. It costs a few cents. The daily budget applies.

## The weekly report

Built from the **daily reports**, not from items ([steps/weekly.ts](steps/weekly.ts), table `weekly_digests`, migration `0003`). Once a week, after Friday 23:00 UTC (`PIPELINE.weeklyDayUtc`, `weeklyHourUtc`), when the daily report of that Friday exists. It takes the newest daily digest of each of the 7 dates ending on that Friday (Saturday's to Friday's daily reports, which cover items up to 06:00 UTC on Friday), then:

1. **Map:** for each desk, the model gets that desk's points from all the days (headline and the start of the text) and groups the ones about the same development into storylines. A point it leaves out becomes its own storyline.
2. **Reduce:** one call writes the week's summary, the order of the sections and the top storylines.
3. **Citations, for the top storylines and the week in brief only:** a last step rewrites each top storyline, and the brief, sentence by sentence, each sentence with up to 3 sources (item keys) the model says support it. The model is shown each point's 4 best sources (3 per storyline for the brief) under short ids and can cite only those; ids it was not shown are dropped. The code cannot check that a source says what the sentence says. An unusable answer leaves that text as it was (no citations). About 11 more calls, around $0.30.
4. Every reference is checked (`weekly-schema.ts`), and the report is stored in one insert. A storyline holds no items: it refers to daily digests and their points, which refer to the items.

**Citations on a weekly that is already stored:** `pnpm analyze:cite` (the newest weekly), `-- --date 2026-10-09` (the week ending that date), `-- --id 2` (one stored row), `-- --dry-run` (make it and print it, store nothing). It runs only the citation step on the stored report (top storylines and the brief), reading the exact daily digests the weekly was built from, and stores the result as one more row; the row it started from is not touched. About $0.30.

A provider failure saves nothing and is tried again a minute later. By hand: `make weekly` (the week that last ended) or `make weekly-date d=2026-10-09` (the 7 daily reports ending on that date); `pnpm analyze:weekly [-- --date D]`. It costs a few cents. Limits of this first version: it inherits the daily report's desks (biggest desk), its cap of 600 items a day and its text quality; a desk with more than 150 points in a week is split in chunks, so a storyline can appear once in each chunk; no reading page yet.

### The AI weekly (a weekly about one topic)

`PIPELINE.weeklyTopics` (`['ai']`) and `WEEKLY_TOPICS` in [config.ts](config.ts) define the topics that get a weekly of their own, made right after the general one on Friday night, or by hand: `pnpm analyze:weekly -- --topic ai` (on the server: `docker compose -f deploy/docker-compose.yml exec analyze pnpm -s analyze:weekly -- --topic ai`). It reads the same seven daily digests, keeps the daily points that have at least one item tagged `ai` (whatever desk the daily put them in), keeps only those items, files the storylines under AI subcategories (Capability, Safety, Governance, Misuse, Labor, Sentiment, Other) instead of desks, and writes the top developments, the summary, the **key themes** and the **bottom line**, each sentence with its sources. About $0.50–1. Stored in `weekly_digests` with `topic = 'ai'`; the page is `/digest/ai/week`; the API takes `?topic=ai`. To add a topic, add it to `WEEKLY_TOPICS` and `weeklyTopics`.

**It never touches the general weekly:** it only adds rows, every query for the general weekly ignores topic rows (and the other way round), and `analyze:cite` looks only at general weeklies unless given `--topic`.

**Deploy order:** run `pnpm db:migrate` (migration `0004`, adds `weekly_digests.topic`) before or together with the deploy. If the code runs first, the general weekly keeps working (it detects the missing column), and a topic weekly fails with a message saying to migrate.

## Places ([steps/places.ts](steps/places.ts), design: [map-places.md](../docs/designs/map-places.md))

A worker of its own, `pnpm analyze:places` (compose service `places`), that is **not part of the stages**: it reads the title and summary of each **kept** item (`ready` or `reported`) that has no places yet, newest first, and asks the cheap model (`MODELS.places`, prompt [places.v1.md](prompts/places.v1.md)) which places below country level it names: cities, regions, straits and seas, facilities. They go to `item_places` (name, a comparable `name_key`, kind, the country the place is in, and whether the item is *about* the place, `event`, or only mentions it); the item is marked in `analyzable_items.places_at`, **also when it has no places**. About half of the items name one. The map's panel lists them for the country picked.

Off unless `PLACES=on`; one worker only (a second would only repeat work: the insert is idempotent). Cost about $0.0001 an item, counted toward the same daily cap under the stage `places`; `PLACES_LOOKBACK_DAYS` (30) bounds how far back it reads. A bad answer or an item the model skipped counts an attempt (`places_attempts`; three and it is left alone); the provider failing counts nothing. To redo items with a better prompt: `UPDATE analyzable_items SET places_at = NULL, places_attempts = 0 WHERE places_prompt = 'places.v1'` (and delete their rows in `item_places`). Needs migration `0011`.


## Novelty ([steps/novelty.ts](steps/novelty.ts), design: [new-kind.md](../docs/designs/new-kind.md))

A worker of its own, `pnpm analyze:novelty` (compose service `novelty`), **not part of the stages**: it embeds the title and summary of each **kept** item (`ready` or `reported`) that has no vector yet, **oldest first by publication**, one batch of 100 at a time (`MODEL_EMBED`, default `openai/text-embedding-3-small`, through OpenRouter, the first 512 numbers of each vector, `item_embeddings`), and scores each **English** item against the English items published before it: the closest earlier item and the cosine similarity to it (`item_novelty`; the similarity is empty when nothing is earlier). English is decided from the text alone ([lib/english.ts](lib/english.ts)); other items are embedded and not scored. The first run is the backfill of the whole kept history, about $0.06 for 27,000 items.

Off unless `NOVELTY=on`; one worker only (the inserts are idempotent). Cost counted toward the same daily cap under the stage `novelty`. The score says what we knew when the item was kept: an earlier item that is kept later is missed by the items scored before it. A batch the service answers with something unusable is set aside until the process restarts; the provider failing counts nothing and is tried again. To score again with another model: set `MODEL_EMBED` (a second set of vectors sits beside the first; `item_novelty` holds one row per item, so delete its rows first). Needs migration `0015`. What is not built yet: the API and the page that list the flagged items, and the feedback.

## Looking at it

`make status` on the server (or `pnpm analyze:status`) prints the queue by state, how long ago each collector stored its last row (a `STALE` flag and a warning when one has been silent too long: Reddit 30 min, news and tweets 3 h; thresholds in [lib/collect-health.ts](lib/collect-health.ts)), what is waiting by kind, the spend, the latest digests and what failed. For more:

```sql
SELECT state, count(*) FROM analyzable_items GROUP BY 1 ORDER BY 1;      -- where the items are
SELECT stage, sum(cost_usd) FROM llm_spend WHERE at > now() - interval '1 day' GROUP BY 1;   -- today's cost
SELECT id, date, jsonb_path_query(content, '$.counts') FROM digests ORDER BY id DESC LIMIT 3;
SELECT last_error, count(*) FROM analyzable_items WHERE state = 'failed' GROUP BY 1;
```

## The stories pipeline (built earlier, not run)

Everything in [stories/](stories/) (`pipeline.ts`, `attach.ts`, `update.ts`, their tests) and the `stories` tables is the earlier design ([docs/designs/analysis-stories.md](../docs/designs/analysis-stories.md)), expected to come back as the end state between stage 2 and the report. Nothing starts it now. Its tests still run. Not inside the folder, because other code uses them: the prompts (`prompts/attach.*`, `prompts/update.*`), `priorLabels`/`attachedKeys` in `items.ts` and the `LIMITS`/`MODELS.attach`/`MODELS.update` settings in `config.ts`. `lib/triage.ts` is shared with stage 1 (its prompt, batching and rendering).

## Tests

`analyze/tests/`: unit tests for the rules, the report's window and desk assignment; integration tests (a local Postgres, `pnpm test:db`) with a fake LLM (`test/fake-llm.ts`) for the queue, enqueue, both stages, the report and all the loops together.

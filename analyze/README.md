# Analysis

Collected items → a daily and a weekly report, and the smaller jobs around them. The design of the pipeline, with five diagrams, is in [docs/designs/analysis-pipeline.md](../docs/designs/analysis-pipeline.md).

![Items go through enqueue, stage 1, stage 2 and the report; every stage reads and writes the state in analyzable_items](../docs/img/analysis-pipeline-shape.png)

The **item** is the unit of work. Each item has one row in `analyzable_items` with its state, the output of each stage and the lease of the worker that has it. Nothing hands items from one stage to the next: a stage writes a state, and the next stage's workers look for that state.

## Everything that runs

The pipeline is one process. The other jobs are workers of their own: each reads and writes the database and none calls another.

| Command | Compose service | What it does | Runs when | More |
|---|---|---|---|---|
| `pnpm analyze` | `analyze` | The pipeline: enqueue, stage 1, stage 2, the daily and the weekly report | always | this page |
| `pnpm analyze:asks` | `asks` | Answers what people ask on the Research page: Tweet lists and Quick lookup | always; idle until someone asks | [Asks and lookups](#asks-and-lookups) |
| `pnpm analyze:research` | `research` | Runs the research agent on the questions asked on the Research page | always; idle until someone asks | [research/README.md](research/README.md) |
| `pnpm analyze:places` | `places` | Finds the places below country level that kept items name, for the map | `PLACES=on` | [Places](#places-stepsplacests-design-map-placesmd) |
| `pnpm analyze:novelty` | `novelty` | Embeds kept items and scores how new each one is, for Signals → Possibly new | `NOVELTY=on` | [Novelty](#novelty-stepsnoveltyts-design-new-kindmd) |
| `pnpm analyze:signals` | `signals` | Once a day, writes leads per country from Reddit comments, for Signals → Countries | `EARLY_SIGNALS=on` | [Early signals](#early-signals) |
| `pnpm analyze:filter-shadow` | `filter-shadow` | Scores Reddit comments with a small classifier in front of stage 1 | `FILTER_SHADOW=on`, and an endpoint of your own | [The filter in front of stage 1](#the-filter-in-front-of-stage-1) |
| `pnpm analyze:watch` | `watch` | Checks the credit, the spending and the collectors every 5 minutes, and says so when something is wrong | always | [The watcher](#the-watcher) |

Run by hand, when needed:

| Command | What it does |
|---|---|
| `pnpm analyze:status` | The queue by state, the collectors, the spend, the latest reports, what failed |
| `pnpm analyze:report` | A daily report now, or for a past day |
| `pnpm analyze:weekly` | A weekly report now, or for a past week or a topic |
| `pnpm analyze:forecast` | The forecasting questions of a weekly report |
| `pnpm analyze:forecast-versions` | Forecasts of the questions written today, in one of four versions |
| `pnpm analyze:resolve-questions` | Resolves the questions whose deadline has passed (experimental) |

Each command is one small file in [commands/](commands/), named after it: `pnpm analyze:asks` is `commands/asks.ts`. The two exceptions are `pnpm analyze`, which is `commands/pipeline.ts`, and `pnpm analyze:filter-shadow`, which is `commands/comment-filter.ts` because it runs the live filter too. The work itself is in [steps/](steps/), [lib/](lib/) and [research/](research/).

Every call to a model is recorded in `llm_spend` with its stage and cost, and all of them count toward one daily budget, `ANALYSIS_DAILY_CAP_USD`.

## Run

```
pnpm analyze
```

It starts the loops and runs until stopped (`Ctrl-C` or `docker stop`): each loop finishes the batch it holds. On the server it is the `analyze` compose service.

| Setting | Meaning | Default |
|---|---|---|
| `ANALYSIS_DAILY_CAP_USD` | USD spent per UTC day across all LLM calls; workers stop claiming when it is spent. `none` lifts it | 20 |
| `ANALYSIS_CHAN` | `on` queues 4chan posts for analysis (the posts the `chan` collector stores). Off by default, and off again is safe: what is queued is still worked through. Read [designs/analysis-chan.md](../docs/designs/analysis-chan.md) before turning it on | off |
| `ANALYSIS_FORUMS` | `on` queues the comments of the forums (LessWrong, EA Forum), the same way. Read [designs/analysis-forums.md](../docs/designs/analysis-forums.md) first | off |
| `FORECAST` | `on` writes [forecasting questions](#forecasting-questions) after each general weekly report. Needs `BRAVE_KEY` | off |
| `FORECASTER_CMD`, `MODEL_FORECAST_RESEARCHER` | how the [forecaster](#forecasts-of-the-questions) is started, and the model that searches the web for it | `docker run` of the image `sentinel-forecaster`, `perplexity/sonar-pro` |
| `MODEL_RESOLVE_DECIDER` | the model that decides when the readers of a [resolution](#resolving-the-questions) do not agree | `anthropic/claude-opus-5.5` |
| `ANALYSIS_STAGE1_WORKERS`, `ANALYSIS_STAGE2_WORKERS` | parallel workers per stage; more drain the queue faster and spend faster | 2 and 2 |
| `MODEL_TRIAGE`, `MODEL_REVIEW`, `MODEL_REPORT` | models for stage 1, stage 2 and the report | see [config.ts](config.ts) |
| `ANALYSIS_ANSWER_TRIES` | how many times a stage 1 or stage 2 call asks for an answer that is not usable before giving up (the queue then counts an attempt) | 1 |
| `COMMENT_MAX_AGE_HOURS` | a Reddit comment older than this is skipped (`stale`); 0: no limit | 24 |
| `PREFILTER_COMMENTS`, `PREFILTER_COMMENT_MAX_CHARS`, `PREFILTER_AUDIT_EVERY` | the rule that skips short comments under a rejected post: `off` to turn it off; the length limit; ask every n-th anyway (0: none) | on, 100, 50 |
| `OPENROUTER_API_KEY` | the key of [OpenRouter](https://openrouter.ai), through which every model is called | none: required |
| `BRAVE_KEY` | a [Brave Search](https://brave.com/search/api/) key: the web search of research, and in a report finding the original article of a source and a better source for a point. Without it they are skipped | none |

Thresholds, batch sizes and the number of workers are in `PIPELINE` in [config.ts](config.ts). They are first guesses. The models can also be changed from the site, in Settings → Analysis.

## The loops ([steps/loops.ts](steps/loops.ts))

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
- **The provider failing** (429, 5xx, timeout, no credit): the items are given back and wait 30 s; nothing is counted. **A bad answer** (not JSON, wrong shape, an item skipped) counts an attempt; the third marks the item `failed` with `last_error`. Stage 1 and stage 2 ask the model once per attempt (`ANALYSIS_ANSWER_TRIES`, default 1), so a bad item is paid for 3 times. The reports and the other jobs still retry a bad answer 3 times inside the call. A `failed` item stays failed until someone resets it:

```sql
UPDATE analyzable_items SET state = 'pending_1', attempts = 0, last_error = NULL, lease_expires_at = NULL
WHERE state = 'failed';   -- or 'pending_2', if it failed in stage 2: check score_1 first
```

## The report

Runs once per day, after 06:00 UTC (`PIPELINE.reportHourUtc`), over the items **published** in the day that just ended (06:00 to 06:00 UTC) that passed stage 2 and that `PIPELINE.reportPass` lets in: importance 7 or more, and of the 6s those stage 1 scored 7 or more (a news article) or 8 or more (anything else). An item with no desk at all, which the report lists under Other, is in at 6. So a heavy day has a longer report: about 570 items a day on average in Nov–Dec 2026, from 340 to 840 (before, the 600 most important, so almost always 600). At most 1000 (`PIPELINE.reportMaxItems`). The 6s left out stay `ready`: kept, searchable, and listed by the reader as not in the report. It does not take every `ready` item: with a backlog or a backfill, `ready` holds items from many days, and each day gets its own report (`pnpm analyze:report -- --date …`). An item that becomes ready after its day's report was made is in the next regeneration of that day, not in a later day's report. It waits for items enqueued before the day's end to finish stages 1 and 2, for up to two hours. A provider failure saves nothing: the items stay `ready` and the next attempt (a minute later) makes the report. If the model gives an unusable answer for a desk, that desk lists one point per item; for the summary, the report has none. Every item the model leaves out still gets its own point.

**Original articles.** A tweet or a Reddit post that says "Reuters reported…" and links to nothing gets its article looked for: a web search from its summary, then the cheap model picks the result that reports the same event from the outlet named, or none ([steps/originals.ts](steps/originals.ts)). Only the top sources of each point, at most 100 a report, and only when `BRAVE_KEY` is set. The item then links to the article and is marked as found by a search.

**Better sources.** A point of the report that lists no good outlet among its three best sources, and is rated 7 or more, gets one looked for: a web search from its headline over the past week, of which only the results from the good outlets are kept, then the cheap model picks the one that reports the same event, or none ([steps/better-sources.ts](steps/better-sources.ts)). The good outlets are a list of sites to edit ([lib/outlets.ts](lib/outlets.ts)). The article is added to the point as its better source; the point keeps its own sources. At most 150 points a report, and only when `BRAVE_KEY` is set.

### Making a report by hand, or for a past day

```bash
pnpm analyze:report                                   # the report of the day that last ended, now, without waiting for the hour or the backlog
pnpm analyze:report -- --date 2026-10-08              # the report of that day: items published from 06:00 UTC the day before to 06:00 UTC that date
pnpm analyze:report -- --from 2026-10-03 --to 2026-10-08   # one for each day
# on the server: docker compose --env-file .env -f deploy/docker-compose.yml exec analyze pnpm -s analyze:report -- --date 2026-10-08
```

A report for a past day is made from the items **published** in its window that passed stage 2, so it is only as full as the analysis of that day: the oldest part of the backlog is analyzed last, and anything published more than 7 days ago is skipped as stale. It is stored as one more row for that date (the reading pages show the newest), and items an earlier report already has keep their first report. It costs a few cents. The daily budget applies.

## The weekly report

Built from the **daily reports**, not from items ([steps/weekly.ts](steps/weekly.ts), table `weekly_digests`). Once a week, after Friday 23:00 UTC (`PIPELINE.weeklyDayUtc`, `weeklyHourUtc`), when the daily report of that Friday exists. It takes the newest daily digest of each of the 7 dates ending on that Friday (Saturday's to Friday's daily reports, which cover items up to 06:00 UTC on Friday), then:

1. **Map:** for each desk, the model gets that desk's points from all the days (headline and the start of the text) and groups the ones about the same development into storylines. A point it leaves out becomes its own storyline.
2. **Reduce:** one call writes the week's summary, the order of the sections and the top storylines. How many go in the top is decided by code ([lib/top.ts](lib/top.ts), `PIPELINE.weeklyTop`): 10 in a usual week, more in a heavy one and fewer in a quiet one, scaled by how many storylines have a severity of 9 or more this week against the median of the 4 weeks before, never fewer than 8 and never more than 20. The model chooses them among the storylines at 9 or more; when it returns fewer than the minimum, the most severe ones it did not choose fill the top. A topic's weekly uses the same rule against the topic's own weeks before (`weeklyTopicTop`): 6 in a usual week, counted at a severity of 8, between 4 and 16. The daily report uses a plain bar instead (`reportTop`): every point at 9 or more, the 6 most severe when fewer reach it, 20 at most.
3. **Citations, for the top storylines and the week in brief only:** a last step rewrites each top storyline, and the brief, sentence by sentence, each sentence with up to 3 sources (item keys) the model says support it. The model is shown each point's 4 best sources (3 per storyline for the brief) under short ids and can cite only those; ids it was not shown are dropped. The code cannot check that a source says what the sentence says. An unusable answer leaves that text as it was (no citations). One more call for each top storyline and one for the brief: around $0.30 for a top of 10.
4. Every reference is checked (`weekly-schema.ts`), and the report is stored in one insert. A storyline holds no items: it refers to daily digests and their points, which refer to the items.

A provider failure saves nothing and is tried again a minute later. By hand: `make weekly` (the week that last ended) or `make weekly-date d=2026-10-09` (the 7 daily reports ending on that date); `pnpm analyze:weekly [-- --date D]`. It costs a few cents. Limits: it inherits the daily report's desks (biggest desk), its rule for which items of a day go in (`PIPELINE.reportPass`) and its text quality; a desk with more than 150 points in a week is split in chunks, so a storyline can appear once in each chunk. The page is `/digest/week`.

### The AI weekly (a weekly about one topic)

`PIPELINE.weeklyTopics` (`['ai']`) and `WEEKLY_TOPICS` in [config.ts](config.ts) define the topics that get a weekly of their own, made right after the general one on Friday night, or by hand: `pnpm analyze:weekly -- --topic ai` (on the server: `docker compose --env-file .env -f deploy/docker-compose.yml exec analyze pnpm -s analyze:weekly -- --topic ai`). It reads the same seven daily digests, keeps the daily points that have at least one item tagged `ai` (whatever desk the daily put them in), keeps only those items, files the storylines under AI subcategories (Capability, Safety, Governance, Misuse, Labor, Sentiment, Other) instead of desks, and writes the top developments, the summary, the **key themes** and the **bottom line**, each sentence with its sources. About $0.50–1. Stored in `weekly_digests` with `topic = 'ai'`; the page is `/digest/ai/week`; the API takes `?topic=ai`. To add a topic, add it to `WEEKLY_TOPICS` and `weeklyTopics`.

**It never touches the general weekly:** it only adds rows, every query for the general weekly ignores topic rows (and the other way round).

## Places ([steps/places.ts](steps/places.ts), design: [map-places.md](../docs/designs/map-places.md))

A worker of its own, `pnpm analyze:places` (compose service `places`), that is **not part of the stages**: it reads the title and summary of each **kept** item (`ready` or `reported`) that has no places yet, newest first, and asks the cheap model (`MODELS.places`, prompt [places.v1.md](prompts/places.v1.md)) which places below country level it names: cities, regions, straits and seas, facilities. They go to `item_places` (name, a comparable `name_key`, kind, the country the place is in, and whether the item is *about* the place, `event`, or only mentions it); the item is marked in `analyzable_items.places_at`, **also when it has no places**. About half of the items name one. The map's panel lists them for the country picked.

Off unless `PLACES=on`; one worker only (a second would only repeat work: the insert is idempotent). Cost about $0.0001 an item, counted toward the same daily cap under the stage `places`; `PLACES_LOOKBACK_DAYS` (30) bounds how far back it reads. A bad answer or an item the model skipped counts an attempt (`places_attempts`; three and it is left alone); the provider failing counts nothing. To redo items with a better prompt: `UPDATE analyzable_items SET places_at = NULL, places_attempts = 0 WHERE places_prompt = 'places.v1'` (and delete their rows in `item_places`).

## Novelty ([steps/novelty.ts](steps/novelty.ts), design: [new-kind.md](../docs/designs/new-kind.md))

A worker of its own, `pnpm analyze:novelty` (compose service `novelty`), **not part of the stages**: it embeds the title and summary of each **kept** item (`ready` or `reported`) that has no vector yet, **oldest first by publication**, one batch of 100 at a time (`MODEL_EMBED`, default `openai/text-embedding-3-small`, through OpenRouter, the first 512 numbers of each vector, `item_embeddings`), and scores each **English** item against the English items published before it: the closest earlier item and the cosine similarity to it (`item_novelty`; the similarity is empty when nothing is earlier). English is decided from the text alone ([lib/english.ts](lib/english.ts)); other items are embedded and not scored. The first run is the backfill of the whole kept history, about $0.06 for 27,000 items.

Off unless `NOVELTY=on`; one worker only (the inserts are idempotent). Cost counted toward the same daily cap under the stage `novelty`. The score says what we knew when the item was kept: an earlier item that is kept later is missed by the items scored before it. A batch the service answers with something unusable is set aside until the process restarts; the provider failing counts nothing and is tried again. To score again with another model: set `MODEL_EMBED` (a second set of vectors sits beside the first; `item_novelty` holds one row per item, so delete its rows first). The flagged items are listed on the site under Signals → Possibly new. Two more switches feed that page from sources stage 1 keeps almost nothing of: `NOVELTY_CHAN=on` (4chan threads, [chan-new.md](../docs/designs/chan-new.md)) and `NOVELTY_UNWATCHED=on` (posts of subreddits nobody polls, [unwatched-subreddits.md](../docs/designs/unwatched-subreddits.md)). Not built: a way to say whether a flag was useful.

## Asks and lookups

One worker, `pnpm analyze:asks` (compose service `asks`), for the two small tools of the Research page. The page only stores the request; the worker does the work and the page reads how it goes.

- **Tweet lists** ([steps/ask.ts](steps/ask.ts), design: [twitter-ask.md](../docs/designs/twitter-ask.md)): two questions put to every tweet of a list or of some accounts. A cheap model judges the tweets 25 at a time, then a stronger model writes one answer that cites the tweets it used.
- **Quick lookup** ([steps/lookup.ts](steps/lookup.ts), design: [event-lookup.md](../docs/designs/event-lookup.md)): describe something that just happened. The description is embedded, the kept items nearest to it by meaning and by words are found, and one model call writes what they say, with citations.

Both keep their state in their own row (`ask_jobs`, `lookups`) with a lease, so a worker that dies loses at most the piece in hand.

## Research

`pnpm analyze:research` (compose service `research`): a main model plans, searchers call tools (our kept items, discussions, the web) and a report is written with its sources. It has its own worker because a run lasts minutes, and a lookup someone is waiting for must not wait behind it. Everything about it is in [research/README.md](research/README.md) and [deep-research.md](../docs/designs/deep-research.md). The web search needs `BRAVE_KEY`.

## Forecasting questions

Yes/no questions about where the top storylines of a weekly report are going ([forecast/](forecast/), tables `forecast_runs` and `forecast_questions`). The method follows [Bosse et al. (2026)](https://arxiv.org/abs/2601.22444).

![The top five storylines of a weekly report go through agents that draft, refine and verify each question and check it for duplicates, with their tools; every question is stored, the page shows the kept ones and analysts rate them](../docs/img/forecast-questions.png)

With `FORECAST=on`, the pipeline runs it once after each general weekly report. It takes 5 storylines, the weekly's top ones first and then the highest severity, and for each:

| Step | Does | Prompt |
|---|---|---|
| draft | up to 3 rough questions | [forecast-draft](prompts/forecast-draft.v1.md) |
| refine | one question from each: title, background, resolution rule, a deadline 14 to 56 days away | [forecast-refine](prompts/forecast-refine.v1.md) |
| verify | is it meaningful, is it unambiguous, can its source be found and trusted, and a rough probability of yes | [forecast-verify](prompts/forecast-verify.v1.md) |
| duplicates | the nearest kept questions that are still open, by meaning; the cheap model says whether they ask the same thing | [forecast-same](prompts/forecast-same.v1.md) |
| baseline | 2 questions in one call with no search, verified the same way, to compare with the rest | [forecast-baseline](prompts/forecast-baseline.v1.md) |

The first three steps are small agents on the research model (`MODEL_RESEARCH`). They may call three of the research tools: `search_items`, `web_search` and `read_item`.

A question is kept when both checks are good or great, its source is found, the probability is strictly between 5 and 95, and it is not a duplicate. Every question is stored, kept or not, with what the verifier said. A stored question is never edited.

By hand:

```
pnpm analyze:forecast                        # the newest general weekly, if it has no questions yet
pnpm analyze:forecast -- --week 2026-12-11   # the weekly that ends on that date
pnpm analyze:forecast -- --again             # a weekly that already has a run
pnpm analyze:forecast -- --storylines 3      # fewer storylines
```

Questions written for an older weekly are marked as backfilled: they were written knowing what came after, so they are a sample and must not be scored.

A run costs about $1.50 and counts toward the daily budget. The limits are in `FORECAST` ([forecast/questions.ts](forecast/questions.ts)) and `FORECAST_JOB` ([forecast/job.ts](forecast/job.ts)); the similarity that makes two questions candidates for a duplicate is a first guess. The page is `/digest/questions`.

### Forecasts of the questions

Each kept question gets a probability on the day it is written, in four versions ([forecast/versions.ts](forecast/versions.ts), table `question_forecasts`). The forecaster is the same in all four, Metaculus's template bot in [forecaster/](../forecaster/README.md); only what it reads first changes. The point is to see whether the monitor's own data makes a forecast better.

![A kept question is forecast in four versions that differ only in what is read first: nothing, the monitor's report, a web report, or both; the same template bot runs five times and the median is the forecast](../docs/img/forecast-versions.png)

| Version | Reads first | Written by |
|---|---|---|
| 1 | nothing | |
| 2 | a report from the monitor's own data | an agent with `search_items` and `read_item` ([forecast/monitor-report.ts](forecast/monitor-report.ts), prompt [forecast-monitor-report](prompts/forecast-monitor-report.v1.md)) |
| 3 | a report from the web | a model that searches the web (`MODEL_FORECAST_RESEARCHER`), with the template's own prompt |
| 4 | both reports | the ones versions 2 and 3 read, when they have run |

Prerequisites: the forecaster's image, built once with `docker build -t sentinel-forecaster forecaster`.

```
pnpm analyze:forecast-versions -- --version 1
pnpm analyze:forecast-versions -- --version 2
pnpm analyze:forecast-versions -- --version 3
pnpm analyze:forecast-versions -- --version 4   # after 2 and 3: it then reads the very reports they read
```

- **Only on the day (UTC) a question is written.** A forecast made later could read what happened since, so it is never made. Run the versions on the same day as `pnpm analyze:forecast`.
- **Only kept questions**, the pipeline's and the baseline's, and never those of a backfilled run.
- **The same input for every version:** the title, the resolution rule and the deadline. The background is left out, because it was written with the monitor's data and the web.
- **The monitor's searches stop at the moment the question was written.** The limit is inside the search tool: an item that entered the monitor later is never returned.
- **5 runs each.** The forecast is the median, and its range the smallest and the largest run: 23% (10% to 50%). A forecast with fewer than 3 runs is not stored and can be asked again.
- **A row is never edited.** It holds every run with its reasoning, what was read, the cost and a hash. A question that has a forecast in a version is skipped, so a second run does nothing.

Twelve questions cost about 30 to 45 cents per version, plus about 40 cents for the monitor's reports. The daily budget applies. Nothing runs the versions automatically, and the command starts the forecaster with `docker run` (`FORECASTER_CMD`), so it runs where Docker is at hand and not inside the `analyze` service. The page is `/digest/questions`.

### Resolving the questions

Experimental: nobody has yet measured how often it is right. After a question's deadline, models find out what happened and store the outcome: yes, no or can't tell ([forecast/resolve.ts](forecast/resolve.ts), table `question_resolutions`). The method is the resolver of [Bosse et al. (2026)](https://arxiv.org/abs/2601.22444), section 3.

![After its deadline a kept question is settled by three readers that each work on their own; when all three give the same outcome that is the outcome, and when they do not a stronger model from another lab decides; the outcome is stored with every reading and the page shows it as experimental](../docs/img/forecast-resolutions.png)

| Who | Model | Prompt |
|---|---|---|
| Readers 1 and 2 | the research model | [forecast-resolve](prompts/forecast-resolve.v1.md), the paper's, adapted |
| Reader 3 | the research model | [forecast-resolve-b](prompts/forecast-resolve-b.v1.md), which tries to disprove each answer before accepting it |
| The decider, only when the readers do not agree | `MODEL_RESOLVE_DECIDER`, a stronger model from another lab | [forecast-resolve-decide](prompts/forecast-resolve-decide.v1.md) |

Prerequisites: `OPENROUTER_API_KEY` and `BRAVE_KEY`.

```
pnpm analyze:resolve-questions              # at most 10 questions, the oldest deadlines first
pnpm analyze:resolve-questions -- --max 3   # at most 3
```

- **Only kept questions whose deadline day is over (UTC)**, and never those of a backfilled run.
- **What a reader is given:** the title, the window, the resolution rule and the sources the question named. Never the background, and never a forecast.
- **The tools:** `search_items`, `read_item`, `web_search` and `open_page`, which returns the text of a web page. It cannot read a PDF or a page behind a login; a reader may then rely on a reliable outlet that reports what the source said.
- **Nothing found is "no"** when the question asks whether an event happened and it is of a kind that would have been widely reported. "Can't tell" is for sources that contradict each other, a rule that is ambiguous about what happened, or a fact that only an unreadable source would carry.
- **A reader that breaks is run once more.** After two failures it counts as not agreeing.
- **When the readers do not agree** the decider is shown the three readings, checks their evidence itself and decides. The row is marked as not agreed: those are the ones for a person to check.
- **A row is never edited**, and a question has one resolution: a second run does nothing. A question whose decider failed is not stored, so the next run tries it again.

A question costs about 15 to 25 cents when the readers agree and about 50 cents when the decider is needed. The daily budget applies, checked before each question; the spend is in `llm_spend` under the stage `resolve`. Nothing runs the command automatically. The page is `/digest/questions`: a resolved question shows its outcome, which opens to each reading.

To try the resolver before any real deadline has passed, [experiments/resolve-questions.ts](experiments/resolve-questions.ts) resolves questions written as of an earlier day and writes a sheet to mark each outcome right or wrong. It stores nothing in the database.

## Early signals

`pnpm analyze:signals` (compose service `signals`, [steps/early-signals.ts](steps/early-signals.ts), design: [early-signals.md](../docs/designs/early-signals.md)). Once a day, after the report's hour, for each country that has a tagged community and at least 500 comments the day before, a model reads a sample of those Reddit comments beside what the daily report already has, and writes **leads**: what commenters report that the report does not have yet. A lead is what people say, not what is true. They are shown under Signals → Countries.

Off unless `EARLY_SIGNALS=on`; one worker only. About $0.075 a country and day, counted toward the daily budget.

## The filter in front of stage 1

Most Reddit comments are rejected by stage 1, so two things keep comments away from the model ([design](../docs/designs/comment-prefilter.md)):

- **A rule, on by default:** a comment under 100 characters whose post was rejected is skipped (`PREFILTER_COMMENTS`, [lib/prefilter.ts](lib/prefilter.ts)). No model, no cost.
- **A small classifier, off by default:** it scores each comment with the chance that stage 1 would pass it. **This repository does not include that model**: it is an HTTP endpoint of your own (`FILTER_URL`, `FILTER_KEY`), so this part does nothing unless you have one.
  - `FILTER_SHADOW=on` only scores comments that stage 1 already judged, to measure the classifier ([steps/filter-shadow.ts](steps/filter-shadow.ts)); nothing is dropped. The scores go to the table `filter_scores`, to be compared by hand with what the stages decided.
  - `COMMENT_FILTER=on` makes it live: comments scoring under the cut are skipped, one in 20 of them is asked anyway as an audit, and stage 1 waits for a score for at most two hours, so a dead endpoint never stops the pipeline ([lib/comment-filter.ts](lib/comment-filter.ts)).

## The watcher

`pnpm analyze:watch` (compose service `watch`, [lib/watch.ts](lib/watch.ts)). Every 5 minutes it checks the OpenRouter credit (as days of runway at the current spending), that the analysis is still paying for calls, and that each collector is storing something. It only reads. What it finds goes to a Slack incoming webhook (`SLACK_WEBHOOK_URL`); without one, to the log.

`WATCH_EXTRA=on` adds a check of each source on its own and that the daily and weekly reports were made ([lib/watch-extra.ts](lib/watch-extra.ts)). The limits are in `WATCH` in [lib/watch.ts](lib/watch.ts) and can be set with `WATCH_MIN_RUNWAY_DAYS`, `WATCH_LOW_CREDIT_USD`, `WATCH_SILENCE_MINUTES` and `WATCH_REMIND_HOURS`.

## Looking at it

`make status` on the server (or `pnpm analyze:status`) prints the queue by state, how long ago each collector stored its last row (a `STALE` flag and a warning when one has been silent too long: Reddit 30 min, news and tweets 3 h; thresholds in [lib/collect-health.ts](lib/collect-health.ts)), what is waiting by kind, the spend, the latest digests and what failed. For more:

```sql
SELECT state, count(*) FROM analyzable_items GROUP BY 1 ORDER BY 1;      -- where the items are
SELECT stage, sum(cost_usd) FROM llm_spend WHERE at > now() - interval '1 day' GROUP BY 1;   -- today's cost
SELECT id, date, jsonb_path_query(content, '$.counts') FROM digests ORDER BY id DESC LIMIT 3;
SELECT last_error, count(*) FROM analyzable_items WHERE state = 'failed' GROUP BY 1;
```

## Tests

`analyze/tests/` holds almost all of them (three small ones sit beside their code in `lib/`). Unit tests (`pnpm test`) cover the rules, the report's window and desk assignment, and the pure parts of every job. Integration tests (`pnpm test:db`, then `pnpm test:integration`) run against a local Postgres with a fake LLM ([test/fake-llm.ts](../test/fake-llm.ts)): the queue, enqueue, both stages, the reports, each worker, and all the loops together.

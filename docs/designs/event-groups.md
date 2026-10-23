# Attaching items to stories by embeddings

**Design only, 2026-10-22; corrected 2026-10-23. Nothing is built, no decision is taken, and the plan is on hold** (see "Where this stands"). The decisions are marked D1 to D7, each with the default this plan assumes. The file is still called `event-groups.md`, from the first version.

> **Correction (2026-10-23).** The first version of this plan proposed new tables, `event_groups` and `event_group_items`, for "the items, from any source, that report the same real-world happening". That layer **already exists in the schema as `stories`**: a development tracked across days and sources, with a `centroid` vector, `first_seen`, `last_seen`, an open or closed status and `merged_into`, and `story_items` for the items in it. It was built, and stopped running on 2026-10-08 when the item-by-item pipeline replaced it ([analysis-stories.md](analysis-stories.md), [analysis-pipeline.md](analysis-pipeline.md)). What this plan changes is only **how an item is attached to a story**: by an embedding and a distance, instead of an LLM that reads each desk's open stories. The new tables are cut down to what is really new.

## What already exists

| Piece | Where | State |
|---|---|---|
| A story: title, summary, open or closed, first and last seen, `centroid`, `merged_into` | `stories` ([store/schema/stories.ts](../../store/schema/stories.ts)) | Built; no longer run. The `centroid` is `vector(1536)` and was never filled |
| An item in a story, as `evidence` or `restatement`, with a `similarity` | `story_items` | Same |
| How relevant a story is to a desk | `story_scopes` | Same |
| Buckets per desk: `new`, `moved`, `weak` (fewer than 2 independent sources), `quiet` | the view `desk_stories` ([store/schema/views.ts](../../store/schema/views.ts)) | Written, not in use |
| A specific happening inside a story (who did what to whom, with a quoted source) | `events`, `event_entities`, `event_evidence` | Tables only; the extraction ("phase 2") was never built |
| Claims with a stance (supports, refutes, restates) and who asserted them | `claims`, `claim_evidence` | Tables only |
| People, organizations and places | `entities`, `entity_mentions` | Tables only |
| An embedding per item | the `embedding` column on each source table, `vector(1536)`, with an HNSW index | Empty |

Stories were grouped by an LLM, one desk at a time, with embeddings "not used in v1" ([analysis-stories.md](analysis-stories.md), decisions table). Not in the schema yet: a record of the pairs a grouper decided, a version to replay with, a history-wide measure of how novel an item is, and recurrence.

## Why embeddings for the attach step, when the stories design chose an LLM

The LLM choice was good for reports: the model groups while it reads. It does not fit what is wanted now:

- The attach must happen **as each item arrives**, and be replayed over the past with a new threshold. An LLM pass over a desk's open stories is a batch job and not repeatable.
- The attach is **training data**. Every pair the system decides, and every one a person checks, is a labeled example for the encoder that will replace it. A distance produces those pairs for free; an LLM's reading does not.
- The cost: embedding an item is about $0.00001. Stage 1 costs 100 times that.

The LLM stays in, for the pairs the distance cannot settle (D5).

## The loop

For each kept item, in the order of `published_at`:

1. **Embed** its title and summary (up to 900 characters, as the places worker reads it).
2. **Find** the nearest *open* story: those whose `last_seen` is less than 72 hours old. There are hundreds, not millions, so a plain scan over their centroids is enough; no vector index is needed.
3. **Decide**, by cosine similarity `s` with the story's centroid:
   - `s >= HIGH`: it joins the story.
   - `s < LOW`: it starts a new story.
   - in between: a cheap model is shown the item and the story's first and latest item and answers *same event* or *different*; the answer is stored as a **pair judgment**.
4. **Update** the story: `last_seen`, the centroid (a running mean), and the item's `kind` in `story_items`. `evidence` or `restatement` is a judgment about what the item adds, which is the novelty question; the first version of this loop leaves it to the existing story update.
5. **Close** a story when 72 hours pass with no new item.

## Data

Most of it exists. What is new:

- **`item_embeddings`** (if the source tables' own `embedding` columns are not used, D3): `item_id` (→ `analyzable_items.id`), `model`, `embedding`, `created_at`. Primary key `(item_id, model)`.
- **`story_pair_judgments`**: `item_id`, `story_id`, `similarity`, `same` (bool), `model`, `prompt`, `created_at`. The stored pairs.
- A way to **replay** (D7): `stories` has no version column. Either a `grouper_version` column on `stories` and `story_items`, or a replay into a scratch database.

Not new, but a constraint: `stories.centroid` and the source tables' `embedding` are `vector(1536)`, the size of `text-embedding-3-small`. An open model with another size (`bge-m3` is 1024) needs a different column or a migration, so D1 and D3 are decided together.

## What it costs

Embedding the kept items of a month (about 40,000) at roughly 200 tokens each is 8 million tokens: under **$0.20 a month** at `text-embedding-3-small` prices. The judged band is a guess to measure: if 10% of items fall in it and one call judges 10, it is 400 cheap calls a month. These are estimates, not measured.

## Telling whether it works

The threshold must not be a guess, and a map that merges unrelated stories is worse than one that does not group.

- **Pair sheet.** Take 300 pairs of items from the last two weeks, sampled in bands of similarity (0.95 to 1, 0.9 to 0.95, and so on down to 0.6), mixing sources and languages. A person marks each *same event*, *same topic, different event*, or *different*. Precision by band gives `HIGH` and `LOW`; it also shows how much "same topic, different event" there is, which is the hard case.
- **Story check.** After a replay, read 100 stories: are they one event? Report the share that mix two events and the share of events split in two.
- **Fixed forever.** The sheet is the **gold set**. Every later change (a model, a threshold, the fine-tuned encoder) is run on it and compared with the LLM judge alone. When the later models are tested, the same sheet should also run **Jev** (TypeSafe AI's hosted model for typed, probabilistic decisions, released 2026-09-15) as a baseline: its speed, cost and calibration claims are the company's own and untested here, and its API, input limit and terms of use are unchecked.

## Decisions

- **D1. Which embedding model.** Open: compare two on the pair sheet before choosing. Candidates: `text-embedding-3-small` through the API (the size the columns were built for; fast to start; pennies) and `bge-m3`, an open multilingual model that costs nothing per item but needs a CPU service on the droplet and a 1024-size vector. Sources include Chinese and Hindi, so cross-language pairs belong in the sheet. Public leaderboards disagree and are a weak guide for one's own data, so the sheet decides.
- **D2. Which items.** Default: the kept ones (`ready`, `reported`), as the map and the places do. Stage 2 lags, so a story forms hours or days late; for training that does not matter (features use `published_at`), but a live alert would need items from stage 1 on.
- **D3. Where the vectors live.** Open: the source tables' empty `embedding` columns (no new table, but one model and one size), or a new `item_embeddings` table keyed by model (a second model sits beside the first).
- **D4. Thresholds.** Default: `HIGH` 0.85 and `LOW` 0.70 as placeholders, set from the pair sheet before anything is shown.
- **D5. The judge.** Default: the cheap model (`MODELS.triage`), only in the band, with its answers stored.
- **D6. Merging two stories later found to be one.** `stories.merged_into` already exists, so a merge is possible; the question is the rule. Default: not in version 1. A split event shows as two stories, and the gold set measures how often.
- **D7. Replay.** Open: a version column, or a scratch database.

## Where this stands

On hold since 2026-10-23. The direction moved from techniques to what an analyst would want to see (a document of its own, not written yet): which classes of event, and whether each is worth building. The first one to test, **novelty relative to history** ("nothing like this in the database"), needs only a nearest-neighbor lookup on kept items and no stories. This plan comes back if a class needs stories: `moved`, `weak`, a contested claim, or escalation.

## Not in this plan

Novelty and escalation models, a model trained on the pairs, entities, events and claims (the unbuilt extraction), stories in the reader's pages and the map, and embeddings for items that are not kept.

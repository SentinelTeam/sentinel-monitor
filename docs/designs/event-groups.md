# Event groups

**Design only, 2026-10-22. Nothing is built. The decisions are marked D1 to D7, each with the default this plan assumes; none is taken yet.** This groups the kept items into *event groups*: the items, from any source, that report the same real-world happening. It is the base for two later pieces, which this document does not design: a **novelty** model (does this item add anything to its group?) and an **escalation** model (will this group grow into a Critical one?). The map has the same need today: its note says "same source count is not same event".

The word *event* is already taken: the table `events` (`store/schema/events.ts`) belongs to the old stories pipeline (who did what to whom, with a quote). It is a different thing and stays untouched; this is `event_groups`.

## Why embeddings here, when the stories design chose an LLM

[analysis-stories.md](analysis-stories.md) grouped with an LLM, one desk at a time, and no longer runs. That was a good choice for reports: the model groups while it reads. It does not fit here:

- The group must be **assigned as each item arrives**, and replayed over the past with a new threshold. An LLM pass over a desk's open stories is a batch job and not repeatable.
- The grouping is **training data**. Every pair the system decides, and every one a person checks, becomes a labeled example for the encoder that will replace it. A distance threshold produces those pairs for free; an LLM's reading does not.
- The cost: embedding an item is about $0.00001. Stage 1 costs 100 times that.

The LLM stays in, for the pairs the distance cannot settle (D5).

## The loop

For each kept item, in the order of `published_at`:

1. **Embed** its title and summary (up to 900 characters, as the places worker reads it).
2. **Find** the nearest *open* group: the groups whose last item is less than 72 hours old. There are hundreds, not millions, so a plain scan over their centroids is enough; no vector index is needed.
3. **Decide**, by cosine similarity `s` with the group's centroid:
   - `s >= HIGH`: it joins the group.
   - `s < LOW`: it starts a new group.
   - in between: a cheap model is shown the item and the group's first and latest item and answers *same event* or *different*; the answer is stored as a **pair judgment**.
4. **Update** the group: item count, last item time, centroid (a running mean).
5. **Close** a group when 72 hours pass with no new item.

Because the order is `published_at` and every decision is stored with its similarity, the whole thing can be **replayed** with other thresholds into a new `grouper_version` without touching the first (D7).

## Data (a migration after `0014`)

- **`item_embeddings`**: `item_id` (→ `analyzable_items.id`), `model` (text), `embedding` (vector), `created_at`. Primary key `(item_id, model)`. A table of its own and not the `embedding` column of each source table: a new model, or the fine-tuned one later, has another size and must sit beside the old one (D3).
- **`event_groups`**: `id`, `version`, `first_published_at`, `last_published_at`, `status` (`open` | `closed`), `item_count`, `centroid`, `created_at`.
- **`event_group_items`**: `group_id`, `item_id`, `published_at`, `similarity` (to the centroid when it joined), `how` (`started` | `near` | `judged`), `version`. Unique `(item_id, version)`.
- **`group_pair_judgments`**: `item_id`, `group_id`, `similarity`, `same` (bool), `model`, `prompt`. The stored pairs.

## What it costs

Embedding the kept items of a month (about 40,000) at roughly 200 tokens each is 8 million tokens: under **$0.20 a month** at `text-embedding-3-small` prices. The judged band is a guess to measure: if 10% of items fall in it and one call judges 10, it is 400 cheap calls a month. These are estimates, not measured.

## Telling whether it works

The threshold must not be a guess, and a map that merges unrelated stories is worse than one that does not group.

- **Pair sheet.** Take 300 pairs of items from the last two weeks, sampled in bands of similarity (0.95 to 1, 0.9 to 0.95, and so on down to 0.6), mixing sources. A person marks each *same event*, *same topic, different event*, or *different*. Precision by band gives `HIGH` and `LOW`; it also shows how much "same topic, different event" there is, which is the hard case.
- **Group check.** After a replay, read 100 groups: are they one event? Report the share that mix two events and the share of events split in two.
- **Fixed forever.** The sheet is the **gold set**. Every later change (a model, a threshold, the fine-tuned encoder) is run on it and compared with the LLM judge alone. When the novelty and escalation models are tested, the same sheet should also run **Jev** (TypeSafe AI's hosted model for typed, probabilistic decisions, released 2026-09-15) as a baseline: its speed, cost and calibration claims are the company's own and untested here, and its API, input limit and terms of use are unchecked.

## Decisions

- **D1. Which embedding model.** Open: compare two on the pair sheet before choosing. Candidates: `text-embedding-3-small` through the API (the size the columns were built for; fast to start; pennies) and `bge-m3`, an open multilingual model that costs nothing per item but needs a CPU service on the droplet and a different vector size. Sources include Chinese and Hindi, so cross-language pairs belong in the sheet. Public leaderboards disagree and are a weak guide for one's own data, so the sheet decides. The model is stored per row (D3), so the first choice does not lock in the next.
- **D2. Which items.** Default: the kept ones (`ready`, `reported`), as the map and the places do. Stage 2 lags, so a group forms hours or days late; for training that does not matter (features use `published_at`), but a live alert would need items from stage 1 on. Revisit when the alerts are designed.
- **D3. Where the vectors live.** Default: the new `item_embeddings` table. The per-source `embedding` columns and their HNSW indexes stay empty and untouched.
- **D4. Thresholds.** Default: `HIGH` 0.85 and `LOW` 0.70 as placeholders, set from the pair sheet before anything is shown.
- **D5. The judge.** Default: the cheap model (`MODELS.triage`), only in the band, with its answers stored.
- **D6. Merging two groups later found to be one.** Default: **not in version 1.** A split event shows as two groups; the gold set measures how often. A merge needs a rule for the pair judgments, and it is not worth it before the numbers.
- **D7. Replay.** Default: every row carries `version`; a replay writes a new version and the old one stays until the owner drops it.

## The worker

A service of its own, `groups`, like `places` ([analyze/places-run.ts](../../analyze/places-run.ts)): a loop that reads the kept items with no embedding, embeds them in batches, then assigns them in `published_at` order. Off unless `GROUPS=on`. Its model cost counts toward `ANALYSIS_DAILY_CAP_USD`. Commands: `pnpm analyze:groups`, and `pnpm analyze:groups -- --replay <version>`. There is no embedding client yet: `analyze/lib/openrouter.ts` has only the chat call.

## Not in this plan

Novelty, escalation, and a model trained on the pairs (they come after the gold set exists). Groups in the reader's pages and the map (a click on a country would show its groups: later, once the groups are trusted). Embeddings for items that are not kept.

## Order of work

1. This document, and the diagram, reviewed.
2. The pair sheet from a sample of the current kept items, **before any code that groups**: it tells whether embeddings separate events at all, with a throwaway script and a few dollars.
3. The migration, the embedding client and the worker, behind `GROUPS=on`.
4. A replay, the group check, then the thresholds.

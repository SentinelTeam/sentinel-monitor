# New kind: flagging items that nothing earlier resembles

**Designed 2026-10-23. Built so far (local, not deployed): the tables, the embedding client, the worker and the API; not the page.** The decisions are marked **D1** to **D10**, each with the default this plan assumes; none is taken yet. A page lists the kept items for which no earlier kept item is close (a "new kind" of thing), each with its closest earlier item beside it, and an analyst can say whether the flag was useful. **The daily and weekly reports are left alone** (decided 2026-10-23): they may take the best flagged items later, once the page has shown the flag is worth it.

The idea is old and has a name, **first story detection**: compare each new document with all earlier ones, and call it new if its nearest neighbour is far ([Petrović, Osborne and Lavrenko, 2010](https://preview.aclanthology.org/fix_video/N10-1021.pdf), for Twitter). What is not settled is how well it works across sources and languages, so version 1 is English only and carries a feedback button.

## What the experiments showed

Two throwaway scripts ([analyze/experiments](../../analyze/experiments), commit `7dec6aa`) scored 27,000 kept items two ways, by word overlap and by `text-embedding-3-small` vectors, and wrote lists for a person to mark. Nobody has marked them yet.

| | |
|---|---|
| all languages | the top of both lists is Hindi, Russian and Chinese feeds: their closest earlier items are in another language, so they look new |
| English only (24,452 of 27,177 kept items, 90%) | the top is specific stories; **13 of the top 40** are in both lists (a voting-machine story, a NATO shipbuilder breach, a database breach claim, an emissions report, a helium shortage) |
| not shown | whether those are really new. Novel text is not always a new kind of thing: a routine security advisory ranks high because its CVE number and product names are unlike earlier advisories |
| cost | embedding every kept item once: **$0.056**; scoring one item against the rest takes about **0.1 s at 24,000 rows** (measured on random vectors on the test database: 9.3 s for a batch of 100, the worst case, the newest items seeing all the earlier ones) |

## The model

For each kept item, **embed once**, when it is kept: its title and stage 2 summary (up to 900 characters). Its **novelty** is one minus the cosine similarity to the most similar **earlier** kept English item (earlier by `published_at`). The score is computed once, against what was embedded at that moment, so it says *what we knew when the item was kept*. An earlier item that is kept later is missed by an item scored before it, and that is accepted.

Nothing is re-embedded unless the model or the text changes; a change costs about $0.06 for the whole kept set.

## Data (migration `0015`)

Only new tables; `analyzable_items` is not touched, so there is no lock on the hot table.

- **`item_embeddings`**: `item_id` (→ `analyzable_items.id`, on delete cascade), `model` (text), `embedding` (`vector(512)`: the first 512 numbers of the model's answer, normalized again, as in the experiment), `english` (bool), `published_at`, `created_at`. Primary key `(item_id, model)`. The date and the language are kept here so the search needs no join to the five source tables.
- **`item_novelty`**: `item_id` (primary key, → `analyzable_items.id`), `model`, `nearest_item_id`, `similarity` (real), `scored_at`. The score is stored as the raw similarity; what counts as flagged is decided when it is read (D6).
- **`item_novelty_feedback`**: `item_id`, `user_email`, `useful` (bool), `created_at`; one row per person and item. These are the labels. The person is the email the API knows them by (it has no id), not a key into the login's tables: with the login off in development the one person has no row there.
- No vector index in version 1: the search scans the English rows (about 24,000 now, and a few thousand a week). That is about 0.1 s an item now, so the backfill of the kept history takes roughly 25 to 30 minutes with the embedding calls, and a few items a minute afterwards cost nothing. The cost grows with the table, about one second an item at 240,000 rows, so **an index is needed well before a few hundred thousand rows: at about 100,000**. pgvector's HNSW index with a filter on date ("published before this item") can return too few rows, and version 0.8's iterative scan (`hnsw.iterative_scan`) is the setting for that; to be tried then, not now.

## The worker

A service of its own, `novelty`, like `places` ([analyze/places-run.ts](../../analyze/places-run.ts)): reads the kept items with no embedding yet, **oldest first by `published_at`** (so the first run builds the history in order), embeds them in batches of 100, decides the language, and scores each English one against the English rows published before it. Off unless `NOVELTY=on`. The embedding client is new: `analyze/lib/openrouter.ts` has only the chat call. Its cost is recorded in `llm_spend` and counts toward `ANALYSIS_DAILY_CAP_USD`. One worker, idempotent inserts, as places.

The first run is the backfill: the whole kept history, about $0.06.

## The API and the page

- `GET /possibly-new?days=&kind=&source=&limit=` (**built 2026-10-23**, `api/possibly-new.ts`): the flagged items of the period, most novel first, each with its closest earlier item (card, similarity) and the answer of the person asking. Open to analysts and above, like Browse. The rule (the top 3% of the last 7 days among items rated 7 or more) is fixed against that 7-day baseline, so an item is flagged or not whatever period is asked.
- `POST /possibly-new/:id/feedback` with `{ useful }` (built): one per person and item; a second one replaces the first.
- The page `/possibly-new` (not built): a list for the last 1, 3, 7 or 30 days, filtered by kind and source. **The closest earlier item is shown beside each flagged one**, so the flag can be checked at a glance. A pair of buttons, useful or not, per item. Hover text in plain words; no counters beyond what is needed.

## Decisions

| | Question | Default of this plan |
|---|---|---|
| **D1** | What the feature is called in the page | **"Possibly new"** (chosen 2026-10-23). "New story" would clash with `stories` and its `new` bucket, and the flag compares items, not events; "possibly" says it is a flag to check. The file keeps its name, and the code says `novelty` |
| **D2** | Which items are scored, and against what | **Kept items, English only, against earlier kept English items.** Other languages wait for the language question; the sources are 90% English |
| **D3** | The text embedded | **Title and stage 2 summary**, 900 characters, as in the experiment |
| **D4** | The embedding model | **`text-embedding-3-small` through OpenRouter, 512 numbers**; the model's name is stored, so another sits beside it |
| **D5** | A vector index | **None** in version 1 |
| **D6** | What is flagged | **The top 3% by novelty of the last 7 days among items rated 7 or more**, worked out when read: no stored threshold to go stale. A first guess |
| **D7** | When the score is computed | **Once, when the item is kept**, against what was embedded then |
| **D8** | How far back | **The whole kept history**, oldest first |
| **D9** | Who sees the page | **Analysts and admins**, as Browse; the reports are untouched |
| **D10** | Feedback | **Stored per user and item**, no summary view yet |

## Tests

- Unit: the language rule, the cut of the vector, the score from a similarity, the flag rule (the top 3% of a period).
- Integration (the test database, which has pgvector): the worker with a fake embedding client writes the rows, scores an item against earlier ones only, skips a non-English item, and a second run writes nothing; the API's list and feedback; a database without the tables answers with an empty list, as the map does without `item_places`.
- Not tested: the real embeddings on the real data beyond the experiment.

## Rollout

1. `db:migrate` (`0015`), then deploy `analyze`, `api` and `report`.
2. `NOVELTY=on`, recreate the `novelty` service. Watch the first day: `make logs s=novelty`, the spend (about $0.06 for the backfill), and the first look: `SELECT n.similarity, i.kind FROM item_novelty n JOIN analyzable_items i ON i.id = n.item_id ORDER BY n.similarity LIMIT 40;`.
3. Open the page, read the top of it, press the buttons.
4. Off: remove the line and recreate the service. What is stored stays.

## Risks

- **The flag may not mean much.** It was not marked. The feedback button is how it is found out, and a flag labeled as an experiment is the honest way to ship it.
- **Novel text is not a new kind of event.** A routine advisory, a weekly report or a name never seen before all look new. The closest earlier item beside each flag is there so a reader can see why.
- **Language.** Version 1 is blind to the other 10%, and an English item can look new only because its earlier report was in Hindi or Russian. The benchmark in the plan ([event-groups.md](event-groups.md), translate or multilingual) is the next step for that.
- **History is three weeks.** "New" means "not in three weeks". A yearly event looks new every year.
- **A new source looks new** on its first days.
- **The English filter is a heuristic**, not audited.

## Not in this plan

The reports, other languages, the "seen and dismissed" and stage 1 pools, grouping into stories, a vector index, and any use of the feedback beyond storing it.

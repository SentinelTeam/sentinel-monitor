# Places on the map

**Phase 1 built 2026-10-21 (decisions D1 to D7 as below), off by default, not deployed. The prompt is **not graded**: on 2026-10-21 the owner skimmed a sheet of 100 random kept items with the model's places (60 name a place, 96 places, 83% of the names appear in the text it saw, nothing else measured) and judged it "broadly right", and **chose to go ahead without grading it**. No precision or recall is known; the day-one watch in "Rollout" is the real check. Phase 2 is not designed. The map is [frontend/map](../../frontend/map) and [api/map/store.ts](../../api/map/store.ts); this adds the places inside a country (cities, regions, straits, facilities) to what a click on a country shows. The decisions are marked **D1** to **D7**, each with the default this plan assumes.

## Why, and what a sample showed

A country is the wrong grain for an analyst: "Iran: Critical" does not say whether it is Hormuz, Tehran or a border. The pipeline tags items by country only (`country:IRN`), so places need a new step.

A throwaway measurement on **2026-10-21**: 200 random kept items of the last 7 days, the title and summary of each given to the cheap model (`MODELS.triage`), 10 items per call. It read the database and wrote nothing. Cost **$0.0215** (28,000 tokens in, 12,000 out, 20 calls).

| | |
|---|---|
| items that name a place below country level | 108 of 200 (**54%**) |
| items with a place *where it happens* (not a dateline) | 93 of 200 (**47%**); news 53%, tweets 38%, Reddit posts 33%, comments 27% |
| places that are where it happens | 156 of 196 (80%) |
| kinds of place | city 77 (39%), region 60, facility 30, water 26, other 3 |
| place is in a country the item is tagged with | 143 of 161 (89%) |
| most named (event) | Strait of Hormuz 11, Riyadh 5, Black Sea 5, Alberta 4, Kyiv 4 |
| cities found in GeoNames cities15000, in the right country | 72 of 77 (94%), but only 54% of those with a single match |
| not found | Wainwright (small town), Sulina, Mansouriyeh, "Washington, D.C." |

What it means: about half the items are locatable; **cities are well under half of the places** (the most named place is a strait), so the feature is "places", not "cities"; extraction is cheap (about $0.0001 an item); the hard part is *placing* the places, not finding them. Margin of the percentages is about ±7 points; 20 samples were read by eye, accuracy was not graded.

## The model

A **place** is what an item is about below country level: `name` (as written in English), `kind` (`city`, `region`, `water`, `facility`, `other`), `country` (ISO alpha-3 of the country it is in, or empty when it is in none or it is not sure), and `role` (`event`: what the item is about happens there or is aimed at it; `mention`: a dateline, where someone spoke, a passing mention). Countries and generic words ("the capital") are not places.

One item has zero or more places. They are **stored per item**, so that every count can follow the same items the panel shows.

## Phases

1. **Extract, store, and list them in the panel** (this plan). No coordinates. Clicking a country shows its places with counts; clicking a place filters the items. It tests whether place data is useful before the expensive part.
2. **Put them on the map.** Resolve each place to coordinates, zoom to the picked country with finer outlines, draw dots. Sketched at the end; not decided.
3. **Later, maybe:** severity per place (the country rule does not carry over: a place has fewer sources), places in the digest and the weekly.

## Phase 1

> **As built, and where it differs from the plan.** (1) A third column, `places_attempts`, bounds the retries of an item the model skips or answers badly (three, as stage 1): with no lease and no attempts an item that always fails would be read again for ever, and paid for. The partial index says the same number. (2) `places_at` is also set for an item with no places. (3) The API names **no places instead of failing** when `item_places` does not exist yet (Postgres 42P01, `orNoPlaces` in [api/map/store.ts](../../api/map/store.ts)): a deploy of the API before `db:migrate`, or a developer's database that is not migrated, would otherwise fail every click on a country. (4) At most 12 places are kept per item (`PLACES.maxPlaces`): more than that is a list. (5) The panel's places are chips; the country code of a place shows beside it when it is not the country picked. Tests: unit (`analyze/lib/places.test.ts`, `api/map/tests/place.test.ts`, `frontend/map`), integration on the test database (`analyze/tests/places.int.test.ts`, `api/map/tests/store.int.test.ts`: the real SQL), and the page driven in a browser on seeded data. **Not done: the graded set of 100 items (waived, see the top), and any run of the worker on the real database** (the 200-item sample and the 100-item sheet used scripts with the same prompt and cleaning, not the worker itself).

### Data (migration `0011_places`)

- **Table `item_places`**: `id`, `item_id` (→ `analyzable_items.id`, on delete cascade), `name`, `name_key`, `kind`, `country`, `role`, `created_at`. `UNIQUE (item_id, name_key, kind)` makes a second write of the same item harmless. Index on `(name_key, kind)` for the places of a country, and on `item_id`. CHECKs on `kind` and `role`.
- **Column `analyzable_items.places_at`** (timestamptz, null): when the item's places were extracted. Null means not yet; an item with **no places is marked too**, or it would be read again forever. Also `places_prompt` (text), as `prompt_1` and `prompt_2` record the prompt of each stage, so a change of prompt is traceable.
- A **partial index** on `analyzable_items (id) WHERE state IN ('ready','reported') AND places_at IS NULL`: what the worker looks for, small. `analyzable_items` holds millions of rows (comments), so building it reads the whole table once; adding a nullable column without a default is instant. Just running the migration is fine. To avoid the blocked writes, add the three columns by hand first and then build the index with `CREATE INDEX CONCURRENTLY` (the index needs the columns); the migration is `IF NOT EXISTS` on both, so it skips them. The header of the migration has the statements; both routes were tried on a scratch database.
- **`name_key`**: the name lowercased, accents and punctuation removed, a leading "the" dropped, so "the Strait of Hormuz", "Strait of Hormuz" and "Hormuz Strait" group. An alias table ("Hormuz Strait" → "Strait of Hormuz") only if the sample shows it is needed; the prompt says to write the common English name, which does most of it.

### The worker

- **A service of its own**, `places`, like `asks`: `analyze/commands/places.ts` (the loop, as [asks.ts](../../analyze/commands/asks.ts)) and `analyze/steps/places.ts` (one slice). Command `pnpm analyze:places`; compose service `places`. It does not touch the stage 1 and stage 2 workers, which are the bottleneck.
- **What it reads**: kept items (`ready` or `reported`) with `places_at IS NULL`, **newest first**, in the lookback window (D3). The text is the item's **title and summary**, already stored, up to 900 characters, not the full text (D5). 10 items per call, a few calls in parallel.
- **What it writes**, in one transaction per batch: the places (`ON CONFLICT DO NOTHING`), and `places_at` on every item of the batch, whether or not it had places. No lease: the insert is idempotent, so two workers racing would only do the work twice (D4). One worker is the setting.
- **The call**: `MODELS.places` (default `MODELS.triage`), effort low, prompt `analyze/prompts/places.v1.md` (the sample's prompt, tuned), the answer validated with zod and **every id answered**: an item the model skipped is a bad answer for that item, retried, and the last attempt leaves it unmarked rather than saying "no places". The same error rules as stage 1 ([triage.ts](../../analyze/lib/triage.ts)): the provider failing counts nothing.
- **Cost**: `recordSpend('places', model)` (the union of stage names gains `places`), counted toward `ANALYSIS_DAILY_CAP_USD`, and `overBudget` stops it. About $0.0001 an item: a month of kept items (about 40,000) is **$4 to $5**, the steady state about **$0.15 a day**.
- **Off by default**: `PLACES=on` in the server's `.env`, as `ANALYSIS_CHAN=on`. Without it the service starts and idles.
- **The backfill is the worker itself**: it works through the lookback window, newest first. No separate command.

### The API

`GET /map/:code?days=` gains `places`: for the items of that country and period (the same set the panel lists), the places grouped by `(name_key, kind)`: `{ key, name, kind, country, items, maxImportance }`, by items, the first 30. Only `role = 'event'` places are counted (D2). `GET /map/:code?place=<key>` lists only the items that have that place. `key` is `kind:name_key`. Both in `api/schemas.ts`; the places are open to anyone, like the rest of the map.

A place whose own `country` differs from the country picked (Riyadh in an Iran item) is listed under the item's country, with its own country shown beside it: the list is *places named in these items*, not *places in this country*.

### The page

In the panel, above the items: a **Places** list (name, a small mark for the kind, the number of items), each a link to `?country=IRN&place=…`; picking one filters the items and shows "← All places". The address holds the place, with the period, the level filter and the country. Empty when the model found none; the panel says so.

### Tests

- Unit: `name_key`, the cleaning of the model's answer (a missing id, a bad kind, a country that is not three letters), the grouping.
- Integration (the test database, as [ask.int.test.ts](../../analyze/tests/ask.int.test.ts)): the step with a fake `callJson` writes the places and marks items with none; a second run writes nothing; a skipped id is left unmarked; the daily cap stops it.
- API: the contract, `?place=` filtering, only `event` places.
- **The graded set of 100 items** (is each place right, is each `event` right, what was missed; precision and recall written in this file) was planned as the gate before turning it on. It was **waived on 2026-10-21**: the sheet was built and skimmed, not graded. To do it later: the grading page and its 100 ids were made by a throwaway script; the method is a random sample of kept items, the real prompt and cleaning, and a page with a button per place.

### Rollout

1. `db:migrate` (`0011`), then deploy `analyze`, `api` and `report` (an `item_places`-aware API on a database without the table would fail).
2. ~~A dry run of the prompt on 100 items, graded as above.~~ Waived (2026-10-21): a sheet of 100 was made and skimmed. **Instead, look at the first results on real data** (below).
3. `PLACES=on`, recreate the `places` service. Watch the first day: `make logs s=places` (no repeated errors), the spend (`make status`: about $4 to $5 for the backfill, and it should not keep climbing), and the panel itself on a few countries: do the places make sense, do datelines or capitals dominate, are there absurd ones? Query for the first look: `SELECT name, kind, country, role, count(*) FROM item_places GROUP BY 1,2,3,4 ORDER BY 5 DESC LIMIT 40;`
4. Off: remove the line and recreate the service. What is stored stays.

## Decisions

| | Question | Default of this plan |
|---|---|---|
| **D1** | Places in general, or cities only | **Places in general**: the most named place of the sample is a strait |
| **D2** | Show `mention` places (datelines) in the list | **No**: stored, not counted, so "Washington" and "Oslo" do not top every list; revisit with real use |
| **D3** | How far back to extract | **30 days** (`PLACES_LOOKBACK_DAYS`), newest first; about $4 to $5 |
| **D4** | Lease in the queue, or an idempotent insert and one worker | **Idempotent insert, one worker**: no change to the stage queue |
| **D5** | Text: the stored summary, or the full text | **The summary**: no new fetch, no stage 2 involvement; the price is places that only the full text names |
| **D6** | A new table, or places as an array on `analyzable_items` | **A table**: counts by place, an index, and the coordinates of phase 2 later |
| **D7** | Phase 1 shows a list only | **A list only**, no dots, until the list proves useful |

## Phase 2 (sketch, to design when phase 1 has run)

- **Resolve once per distinct place, not per item**: a table `places` keyed `(name_key, kind, country)` with `lat`, `lon`, `source`, `confidence`, filled by a worker as new keys appear. Roughly 3,000 to 5,000 distinct places a week, so even a rate-limited service is hours, not days.
- **Cities and towns**: GeoNames `cities500` (about 200,000 places of 500 or more people; `cities15000` misses small towns such as Wainwright), by name and country, the most populous when several match. Name variants ("Washington, D.C.") need aliases, and GeoNames' alternate names cover most.
- **Regions, straits, seas, facilities**: no city gazetteer has them. Candidates: Natural Earth (named marine areas, admin-1 regions), OurAirports for airports, and the model's approximate coordinates as a last resort, **stored as approximate** and drawn as an area or a ring, never a precise dot.
- **The map**: zoom to the picked country and load its borders at 1:10m on demand (the world is 1:110m: Gaza is a dot at that scale), the places as circles sized by items, colored by the severity rule applied to the place.
- **The honest limit**: an ambiguous name resolved wrong puts a dot in the wrong place with full confidence. Only name and country can be matched; "Springfield" cannot.

## Risks

- **Precision of the model** (a place that is not in the text, a wrong `role`): the graded set before turning it on, and `places_prompt` so a better prompt can re-run the items of the old one.
- **Coverage**: about half the items name no place; a country with few locatable items shows an empty list. That is true, not a bug, and the page says so.
- **Cost drift**: capped by the daily budget; the lookback is the other lever.
- **Datelines and capitals dominate**: D2 and the `event` role are the guard; checked on the graded set.
- **Resolution lag** (phase 2): until a place is resolved it has no dot; the list never waits for it.

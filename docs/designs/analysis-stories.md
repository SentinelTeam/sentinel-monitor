# Analysis with stories: design

**Status:** design agreed 2026-10-04 and **built** (`analyze/`: rules → triage → attach per desk → story update, in runs over a window of time). Stories are expected to be the **end state**. The step before it, which works item by item and ends in a daily report without stories, is [analysis-pipeline.md](analysis-pipeline.md); stories slot in between its stage 2 and its report.
**Diagram:** [analysis-stories.html](analysis-stories.html) (open in a browser).

*Written before it was built. Where it disagrees with the code, the code is right: see [analyze/README.md](../../analyze/README.md).*

## Goal

Turn everything the collectors store into **stories**: developments tracked across days and across sources. Each desk (a scope such as `country:CN` or `ai`) sees what is NEW, what MOVED and what is WEAK. This is the layer that the daily digest reads.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| LLM provider | **OpenRouter** for every LLM step | One API, many models; the cheap and strong models can be switched without code changes |
| First LLM step | **Every item gets a small triage label** (relevant, score, scopes, reason) | Irrelevant items never become stories, so the story layer stays clean |
| Comments | Sent to triage **together with their post** (one call = a post and its new comments) | Cheaper than one call per comment, and the model reads each comment in context |
| Comments and stories | A relevant comment can **start a story** like any other item | Some developments only appear in comment threads |
| Grouping into stories | **An LLM, one desk at a time**, not embeddings | The old reddit tool never ran clustering in production and its reports are good: the LLM groups while it reads. "Same event" vs "same topic" is a judgement, and an LLM makes it better than a distance threshold |
| Embeddings | **Not used in v1.** The `embedding` and `centroid` columns stay, unused | Added back only to shortlist candidate stories if a desk's open-story list outgrows a prompt |
| Cadence | A **run every ~15 minutes** over what arrived since the last run, then exit | Same model as the news collector; simple to schedule and to re-run |

## One run

```
0. open a run                    runs: window, models, status
1. read new items                analyzable_items, collected since the last run
2. rules (no LLM)                skip deleted/removed, too short, spam patterns
3. triage (cheap model)          every item → item_labels; ~25 items per call; a post + its new comments together
      not relevant → stops here, label kept (can be re-judged with a better prompt)
4. attach (LLM, per desk)        the desk's open stories (seen in the last ~7 days) as short cards
                                 + ~25 new relevant items with that scope
                                 → each item: an existing story (MOVED) or a new story (NEW)
5. story update (strong model)   only stories touched in this run: title, summary,
                                 each new item marked evidence or restatement
6. close the run                 counts per stage, cost_usd, status
```

- An item with two scopes is offered to both desks. If both attach it to the same story, the unique index on `(item, story)` in `story_items` keeps it to one row.
- Stage 4 is the usul `DATA_MODEL.md` "attach" step, run per desk so the list of open stories fits in a prompt.
- Every LLM output is validated before it is written. Story refs and item ids must be ones we sent. Later, quotes must appear verbatim in the item.

## Schema changes this needs

- **`item_labels` comes back.** It now has a writer (stage 3): `run_id`, the exclusive arc to the five source tables, `relevant`, `score` (1–10), `scopes text[]`, `reason`, `model`. It is unique per (item, run) so a re-run can label again.
- Nothing else for phase 1. `stories`, `story_scopes`, `story_items` and `runs` already exist.

## Volume and cost (rough estimates, to be replaced by measurements)

Per day, once the collectors reach a steady state:

| Stage | Estimate |
|---|---|
| Items arriving (Reddit posts, comments, news) | ~130,000 |
| Pass the rules | ~110,000 |
| Triage calls (~25 items each) | ~5,000 |
| Relevant items | ~15,000 (10–15%) |
| Attach calls | ~600 |
| Stories touched → story-update calls | ~1,500 |

**The cost sits in triage**, the only LLM step that sees every item: roughly 20M input tokens a day plus a few million output tokens. On a cheap model that's probably single-digit to low double-digit dollars a day. Model choice changes this a lot, so the models are picked with a measured test (below).

## Phases

1. **Pipeline core:** run bookkeeping, rules, triage, attach, story update. NEW / MOVED / WEAK as SQL views.
2. **Extraction in the story update:** entities, events and claims, with quotes checked against the item text.
3. **The digest page:** desk views frozen daily into `digests`, plus the Next.js page that shows them.

## Open questions

1. **Which two models.** Test about 200 real items from the database on a few cheap OpenRouter models for triage, and a couple of stronger ones for story updates. Compare quality and cost before choosing.
2. **What makes an item relevant.** The triage prompt needs a short definition per scope (what the China desk, the AI desk and so on care about). usul's per-country prompts and eye-of-sauron's importance prompt are the starting material.
3. **The story card format** shown to the attach step: title, one-line summary, last seen, maybe the two latest items. Short enough for ~300 cards per prompt.
4. **When a story closes**, and so stops being offered to attach: after N days with no new items?
5. **Database budget.** Connections and size, now that the pipeline adds writes (see the `DB_POOL_MAX` commit).

## Needs

- `OPENROUTER_API_KEY` in `.env`.

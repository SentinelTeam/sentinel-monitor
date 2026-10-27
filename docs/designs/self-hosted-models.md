# Self-hosted or lean models for the analysis: what is open

**Written 2026-10-26 from a day of reading. Nothing is built and nothing is decided.** This note puts the reading next to what the pipeline does today, so that a later decision starts from the facts here and not from memory.

## What the pipeline uses today

Every call goes to OpenRouter, with one model per job, each set by an environment variable (`analyze/config.ts`, `MODEL_*`):

| Job | Volume | Model class today |
|---|---|---|
| stage 1 triage, asks filter, places, original-article finder | every item (comments are 93% of the volume) | the cheap model (`luna`) |
| stage 2 review, attach, update, the reports, ask summaries | only what passed stage 1 | the strong model (`sol`) |
| embeddings (the "Possibly new" flag) | every kept item once | `text-embedding-3-small` through OpenRouter |

Two facts matter for any move:

- **The endpoint is fixed in code.** `analyze/lib/openrouter.ts` and `analyze/lib/embed.ts` each hold the OpenRouter URL as a constant and read `OPENROUTER_API_KEY`. A model served somewhere else that speaks the same chat and embeddings format would need the URL (and the key) to be settings. That is a small change, not a rewrite.
- **Embeddings are stored with the name of the model that made them** (a second model can sit beside the first), but `stories.centroid` is `vector(1536)`, so a model with another size needs a migration.

## Where it could pay, in the order the pipeline hurts

1. **Stage 1 (the cheap, high-volume call).** It sees everything and its job is narrow: a score and a few labels. The most likely place for a small model to be good enough, and the only one where volume could make a server cheaper than the per-call price. Needs a check against the current model's scores on the same items before anyone trusts it.
2. **Embeddings for "Possibly new".** The flag is English only because a multilingual model was not tried (open item in [new-kind.md](new-kind.md)). `bge-m3` is a multilingual open model already named in [event-groups.md](event-groups.md) as one to benchmark. The whole kept set costs $0.06 to embed with the hosted model, so money is no reason here; language is.
3. **Stage 2 and the reports.** These need the strongest model; the reading gives no reason to move them.

## What it would cost to find out (not done)

- A GPU server or a rented one, kept up or started on demand; the pipeline runs all day, so "on demand" needs thought.
- A sheet of items scored by both models, and the agreement measured (the same kind of sheet the places prompt and the "Possibly new" lists still lack).
- Failure handling for a server that is down: the pipeline already separates "the provider failed" from "the item failed" (`analyze/lib/llm-error.ts`), and that should hold.

## My reading notes

_To fill in by the owner: what the day's reading found about lean models, sizes, quantization, serving tools and real costs. Anything here that is a figure should carry its source._

## Decision

None. If it resumes, the first step is small: make the endpoint a setting, point stage 1 at a local model on a sample of 500 items, and compare scores.

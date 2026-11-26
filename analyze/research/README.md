# Research (deep research)

A question that needs several searches, answered with a sourced report: a main model plans, searchers look through our kept items and the web, the main model writes the report, and the code checks that every citation names something that was really retrieved. Why it exists and why there is no agent framework: [docs/designs/deep-research.md](../../docs/designs/deep-research.md). What was measured and what went wrong, commit by commit: [deep-research-log.md](../../docs/designs/deep-research-log.md).

## Where things are

| File | What it does |
|---|---|
| `loop.ts` | The loop. It knows nothing of the network or the database: the model turn, the tools, the cancel check and the ledger are passed in. The rules live here: the money, the limits, bad tool calls, the trace |
| `tools.ts` | The tools a model can call: a name, a description, a zod schema for the arguments, and a function that returns text. The searchers have five: `search_items`, `web_search`, `search_discussions`, `read_thread` and `read_item` (the text of an item a search already found: the fetched article, the post or tweet itself, not its summary). Also `Evidence`: everything a tool showed the model, by the key it must cite |
| `sources.ts` | After each round, one line for each key the findings name (kind, source, date, title), so the main model can tell a news item from a discussion post. Pure; the loop adds it to the conversation |
| `answer.ts` | Answers a question a person asked about a run, from the report and the sources the run already holds: one model turn, no tools, no new search. Pure but for the model turn, which is passed in; the worker (`workQuestion`) calls it |
| `cite.ts` | Takes out citations of sources the run never retrieved |
| `score.ts` | What can be said about a report without a model (share of sentences cited, invented citations, expected items found) |
| `worker.ts` | Takes a queued run from `research_runs`, runs the loop with the real models, keeps the row up to date (trace, cost, lease), handles cancel and retries |
| `../research-run.ts` | The entry point of the worker: `pnpm analyze:research` |
| `../prompts/research-*.v1.md` | The prompts (prompts are versioned; `analyze/config.ts` points at the current ones) |
| `../experiments/research-trial.ts` | One real run on one question, read only. Costs real money: the cap defaults to $0.10 |
| `../experiments/research-gold.ts` | Many questions with a score table. Will not start without `--budget`; `--dry` lists what would run. See `../experiments/research/README.md` |

## Add a tool

1. In `tools.ts`, inside `researchTools`, add a `defineTool({ name, description, parameters, example, run })` and put it in the array that function returns. `parameters` is a zod schema; `run` gets the parsed arguments and returns text for the model.
2. Give what it shows a key the model can cite, and keep it in `evidence` (see how `web_search` does it), so that the report's citations can be checked. If it uses a new kind of key, add its letter in `cite.ts`, `score.ts` and `frontend/ask/lookup.ts`.
3. If it spends money, call `deps.onUsage({ costUsd, inputTokens, outputTokens }, 'name')`, so that it counts against the run's cap and is written to the ledger (`ledgerModel` in `worker.ts` says under what name).
4. Throw `ToolFailed` for a failure the model can work around ("the service is down"); anything else you throw stops the run. A tool never throws at the model for bad arguments: `defineTool` answers those itself.
5. Test it in `analyze/tests/research-tools.test.ts` with the real dependency replaced.

## Add a step to the loop

The loop has two levels (the main model and the searchers) and no framework on purpose. Before adding a third level or a step that waits for a person, read "Why we roll our own loop" in the design: it says when a framework would pay for itself. A change to the loop is tested in `analyze/tests/research-loop.test.ts` with a scripted model: write the test first, it takes a few lines, and it is the only way to test an agent without paying for it. A new kind of trace event also goes in `api/schemas.ts` (`ResearchStep`) and in `frontend/ask/research.ts`.

## Test it

```
pnpm exec vitest run --project unit analyze/tests/research-            # loop, tools, cite, score: no database, no network
pnpm test:db && pnpm exec vitest run --project integration analyze/tests/research.int.test.ts api/research/tests/store.int.test.ts store/schema.int.test.ts
```

A real run (costs cents; reads the database you point `DATABASE_URL` at and writes nothing):

```
pnpm exec tsx analyze/experiments/research-trial.ts "your question" --cap 0.10
```

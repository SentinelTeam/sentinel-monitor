# Deep research (Ask → Research)

Written 2026-11-13. Status: **design only, nothing built.** Decisions 1 to 3 below were made by the user on 2026-11-13; the rest is a proposal.

## Goal

An analyst asks a question that one retrieval cannot answer ("how did the METR story evolve, who pushed it, and what is public that we do not have?"). The tool plans
sub-questions, searches **our store and the live web** several times, and writes a longer report where every claim cites an item id or a URL. It is the multi-step
version of Event lookup (`event-lookup.md`): that one retrieves once and calls the model once.

## Decisions made

1. **Scope: store plus live web.** Brave web search is a tool from the first version, next to the store tools. The report separates "what we have" from "what is public and
   we do not have" (the second is the part Event lookup cannot do).
2. **Run style: live trace, plan visible.** The page shows the plan first, then each sub-question filling in as it runs (queries, items found, sources), a spend meter, and a
   cancel button. Same transport as lookups: a row in a table, a worker, the page polls every 2 seconds. No streaming server.
3. **Budget: a hard dollar cap per run, chosen by the user** (proposed choices 0.10 / 0.25 / 0.50, default 0.25). The loop checks spend before every step; when the cap is hit
   it stops and writes the report from what it has, marked "partial". Spend goes to the ledger (a new stage, `research`) and counts toward `ANALYSIS_DAILY_CAP_USD`.

4. **Framework: none. A hand-written loop on `analyze/lib/openrouter.ts`** (decided 2026-11-13). See "Why no framework" below.

## Why no framework (decided)

- The code already calls models through one choke point, `openrouter.ts` (`callJson`, the spend counter, `llm-error.ts` rules, the ledger). Every framework looked at would route around it, and the dollar cap is exactly where they are weakest (the Vercel AI SDK's `usage` is the last step only; cost sits in `providerMetadata` per step).
- Checked 2026-11-13 (GitHub API, docs, search): smolagents is Python and its releases stopped in May (0 of 30 recent PRs merged); Pydantic AI is well kept but Python (second runtime, tools are in TypeScript); LangGraph.js is healthy but brings state channels and checkpointers we do not need; the Vercel AI SDK renamed its agent API between v5 and v6 and has no v7 migration notes; LlamaIndexTS and workflows-ts are archived.
- The builder write-ups (Anthropic, LangChain, Tavily, TinyFish, Onyx, mcp-agent, Burleigh, dzhng) mostly do not say which they used, and their lessons are about architecture: keep it shallow, no planner as a separate call, no sub-agent per query, one-shot report writing.
- The three reasons a framework pays for itself (state across sessions, human in the loop, real multi-agent coordination) score about 0.5 to 1 of 3 here: the searchers are independent fan-out (`Promise.all`), a run is minutes with a hard cap, and plan approval was not chosen.
- **Revisit if:** plan approval or any wait-for-a-person step is added; runs need resume after a crash or follow-up questions that continue a run; the lead spawns sub-agents that share state; or the loop passes about five step types. LangGraph.js is the first thing to look at then, with the tools and trace schema unchanged.
- Keep the loop behind one small interface and the tools as zod-defined functions so a later swap touches one file. First build: tool calling in `openrouter.ts` plus the cost log.

## Proposed design (not decided)

### The loop, in plain TypeScript

Two levels, as the write-ups that worked kept it (Onyx: "only 2 levels deep"; TinyFish: a separate planner call lost context). Every step emits a **trace event** that the page renders:

1. The **orchestrator** is one model with a running history. Its first turn is the plan (3 to 6 sub-questions, in its own words, shown at once). It then calls `delegate(sub_question)`; several `delegate` calls in one turn run in parallel (concurrency 3).
2. A **searcher** (what `delegate` runs) is a short tool-use loop (max 4 tool calls) over the tools below. It returns findings with citations, not raw results.
3. After a round the orchestrator either delegates again (at most 2 more rounds, only for a clear gap and while budget remains) or writes the report.
4. The **report** is written once by the orchestrator, with `[n12]` item citations and `[w3]` web citations. Citations to anything not retrieved are removed in code (as in lookups).

The loop in `analyze/research/loop.ts` knows nothing about the network: the model call and the tools are injected, so it is tested with a scripted fake model.

### Where the code goes

One folder for the feature, inside `analyze/` where the shared pieces (ledger, daily cap, model routing, embeddings) already are:

```
analyze/research/   tools.ts, loop.ts, cite.ts, prompts/, the worker step and its entry point, the trial scripts and gold questions
analyze/lib/        openrouter.ts (+ callTools), find-items.ts (retrieval shared with lookup), spend.ts: shared, stay where they are
store/schema/asks.ts   research_runs, next to lookups (migration 0021)
api/research.ts, frontend/ask/Research*.tsx   follow the layer folders as lookups does
```

A separate package was considered and left for later: it would need the ledger and the retrieval behind interfaces, for a benefit nobody has asked for yet.

### Tools the searchers get

| Tool | What it does | Exists today |
|---|---|---|
| `search_items` | vector + word search over kept items, with day window, source, place filters | yes (`analyze/lib/lookup.ts`, `mergeHits`, `collapseCopies`) |
| `get_item` | the full stage 2 summary and metadata of one item | partly (API reads) |
| `web_search` | Brave search, titles and snippets | key exists (`originals.ts`) |
| `fetch_page` | text of one URL | article text service (built 2026-10-08, undeployed) |

### Rows and trace

A `research_runs` table (like `lookups`): question, cap, status, plan (json), steps (json: one entry per step with tool calls, items, cost), report, spend, timestamps.
The worker is **its own** (`pnpm analyze:research`, a compose service): the asks worker does one job at a time with a 20-minute hang watchdog, so a run of minutes would block lookups that someone is waiting for. The trace the page draws is just `steps` read back, so the same data gives the live view, the saved run, and the logs for evals.

## Cost (to be measured, not known)

Event lookup is about $0.02 (one call, ~10k tokens in). A run is roughly a plan call, 4 to 6 searchers of 2 to 4 calls each, and a synthesis. A guess of $0.10 to $0.50 depends on
how much text the web tools return; **the first thing to build is the cost log, and the cap values should come from real runs.**

## Not decided yet

- From the write-ups, to test on a few real questions: pass raw search results to the model with linear history (Onyx) or distill each tool output into a short note (Tavily). (Plan as part of the orchestrator's own context is decided above.)
- Citations checked in code, not by a model (mcp-agent: "if we can check it deterministically, do it in code"). Already the plan for `[n12]` and `[w3]`.
- Which models for plan / search / synthesize (cheap for the first two is the plan; to check against the eval set).
- Whether `fetch_page` is in v1 (without it the web part only has snippets).
- Prompt-injection: web pages and items are untrusted text; the prompts must say so, and tools must be read-only (they are).
- What the blog post and the screenshot show: the live trace of one real question, plus a hand-drawn board (as `twitter-ask.html`).
- A gold set of questions to compare loop designs (shares the eval set planned for stage 1 and retrieval).
- Contributors: a short README section, "add a tool" and "add a step", pointing at the registry.

## Not built

Everything. Build order (12 commits, each reviewed before the next): this design; one request path in `openrouter.ts`; `callTools`; `research_runs`; shared `find-items`; the tools; the loop;
the worker and prompts (first real run, $0.10 cap); gold questions and trial runner; `/research` API; the Ask → Research tab; status and contributor notes.
Not in v1: `fetch_page`, follow-up questions on a run, plan approval. A running log for the blog post is in `deep-research-log.md`.

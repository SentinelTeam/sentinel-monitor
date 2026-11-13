# Deep research: build log (material for the blog post)

A running notebook, not a design. One entry per commit: what was decided, what was measured, what went wrong. Numbers only when measured; "not measured" otherwise.

## Why build it, honestly

- The goal (set by the user, 2026-11-13): accurate data and reports on fresh events, from our collected data plus web search. The daily and weekly reports use fixed categories, so what does not fit them is represented badly or not at all; this starts from a question instead.
- Event lookup (one retrieval, one model call, about $0.02) answers "what do we have about this?". Nobody has yet asked for more; the need for a multi-step tool is **not validated**. Recorded 2026-11-13.
- The reasons that do hold: the hosted deep-research products search the open web and cannot see our store (collected posts, vectors, scores, places); a hard dollar cap per run; every claim cites an item id or a URL.
- Also true: it is interesting to build, and it is material for a post. Say so in the post.

## Decisions (2026-11-13), with how they were reached

- **No framework.** Looked at smolagents (releases stopped May 2026, 0 of 30 recent PRs merged), Pydantic AI (good, but Python), LangGraph.js (healthy, more than needed), the Vercel AI SDK (agent API renamed between v5 and v6; `usage` of a multi-step run is the last step only), LlamaIndexTS (archived). Method: GitHub API for stars, release dates and the share of recent PRs merged; the docs; search. The builder write-ups mostly do not say which they used.
- **The test for "does a framework pay for itself":** state across sessions, human in the loop, real multi-agent coordination. Here about 0.5 to 1 of 3.
- **Two levels, the orchestrator plans in its own context** (from TinyFish, Onyx, LangChain: separate planner lost context; parallel report writing gave disjoint reports).
- **Its own worker**, not the asks worker, so a run of minutes does not block lookups.

## Commits

(each entry added with its commit)

### 3. One request path in openrouter.ts (refactor, no behaviour change)

`callJson` did two jobs: talk to OpenRouter (key, retries, what a failure is blamed on, the cost of each answered call) and read a JSON answer. A turn with tools needs the first job and a different second one, so the first is now `chat()` and `callJson` is a thin caller of it. Why not copy the retry code: it is the part with the rules the queue depends on (a provider failure costs the item nothing, a bad answer counts), and two copies would drift.
Checked by the 25 existing tests of `openrouter.ts` and `routing.ts`, which stub fetch and cover each way a call can fail; they passed unchanged. The full unit suite has one failure, `api/items.test.ts`, which fails the same way without this change (a hardcoded date now over 30 days back).

### 4. callTools: one turn with tools

A research run is a conversation where the model may call tools. `callTools()` does exactly one turn of it: sends the messages and the tools (as JSON schema made from zod), and returns the words and/or the tool calls the model asked for. The loop, the limits and the money stay with the caller. Two decisions worth saying in the post:
- The arguments of a tool call come back **as text, not parsed**. Models send malformed JSON now and then; what to do then (tell the model what was wrong so it tries again) belongs in the loop, not here.
- An answer with neither words nor tool calls counts as a bad answer, like an empty JSON answer: asked again, and still charged (OpenRouter charges for it).
`tool_choice: 'none'` makes the model answer in words; the loop uses it for the last turn, when the budget is used up, so a run at its cap still ends with a report.
Checked with 7 new tests (fetch stubbed): the request body, the cost, unparsed arguments, empty arguments, old tool calls sent back in the wire format, empty and malformed answers, a provider failure. Not checked against the real OpenRouter yet (commit 8).

### 5. The table: research_runs (migration 0021)

One row per run: the question, how far back the items may be, the dollar cap, the status, and what came of it. Two columns carry the idea of the feature:
- `steps` (jsonb, appended to as the run goes) is the **trace**. The page draws it; the saved run, the logs for evals and the live view are the same data, so there is no second format to keep in step.
- `partial` marks a report written after the cap was reached (or with a gap the model named), so the page can say so instead of presenting it as complete.
Status, lease and attempts are the same as `lookups`, on purpose: the worker will claim, lease and fail runs the way it does lookups, and the same cancel rule applies (the API sets `cancelled`; the worker stops at the next step). Cost goes to the ledger under a new stage `research`.
Checked on the throwaway Postgres: defaults, the status check, appended steps keep their order.

### 6. Finding items moved out of the lookup (refactor)

The search that finds the kept items about a description (the vectors, the words, merging, collapsing copies of one headline) lived inside the lookup step. Research needs the same search as a tool, so it moved to `analyze/lib/find-items.ts` (`findItems`) and the lookup calls it. Not a copy: if the retrieval is improved, both features gain from it. No change in what a lookup does; its 5 integration tests and 23 unit tests pass unchanged.

### 7. The tools: search_items and web_search

Two tools, not the three of the design: `get_item` is dropped, because a search result already carries the stage 2 summary, the source and the date, so a second tool would return the same text. `fetch_page` stays out of v1 (the article text service is not deployed), so the web side is titles, addresses and snippets.
Decisions worth saying in the post:
- **Every tool returns text and never throws at the model.** A call with bad JSON or a wrong argument is answered with what was wrong ("Error: bad arguments for search_items: ...") so the model corrects itself in the next turn. A failure that is *not* the model's (the database, the embedding provider) is thrown, so the run stops and is retried instead of the model reasoning around an outage. Web search is the exception on purpose: no key or a quota is told to the model, which goes on with our own items.
- **Everything the model sees is kept as evidence**, under the key it must cite it by: `[n12]` for an item of ours, `[w3]` for a web page (the same page found twice keeps its key). The report's citations are later checked against this, in code.
- Search is the lookup's search (`findItems`), 10 items a call, summaries cut at 500 characters.
8 unit tests with the search and Brave replaced. Not run against the real database or Brave yet (commit 8).

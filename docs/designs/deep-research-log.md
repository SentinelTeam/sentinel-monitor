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

### 8. The loop (analyze/research/loop.ts) and the citation check

The heart of it, written so that it knows nothing of the network or the database: the model turn, the tools, the cancel check and the ledger are passed in. That is what lets 12 tests run it with a scripted model in milliseconds, and it is the answer to "how do you test an agent without paying for it".
How it works: the main model gets the question and writes a plan as its first words, then calls `delegate(sub_question)`, several times in one turn if it likes; those run at the same time (3 at once). A searcher is a short loop of its own (search_items, web_search, at most 4 turns) that ends by writing findings with the keys to cite. The main model reads the findings and either delegates again or answers in words, and that answer is the report.
The rules, each with a test:
- **Money.** Searching stops when the spend reaches the cap *minus a reserve for the report* (25%, at least $0.02). So a run normally ends under its cap, and a run that runs out of budget still writes a report (the last turn is sent with `tool_choice: none`) and marks it **partial**. The overshoot that remains is calls already in flight when the line is crossed; I have not measured it.
- **Limits.** 4 rounds of the main model, 5 delegations a turn, 3 searches at once, 4 turns per searcher. Extra delegations are answered with an error, not silently dropped.
- **Bad tool calls are answered, not thrown** (bad JSON, bad arguments, a tool that does not exist).
- **A searcher whose model gives unusable answers fails that one search**, and the main model is told; the run goes on. A provider failure, a cancel or a database error stops the run, and the other searches stop at their next step instead of spending on.
- **A model that answers without searching** is asked once to search; if it still does not, the report is marked partial.
- **Citations are checked in code** (cite.ts): a `[n12]` or `[w3]` the run never retrieved is taken out and counted. The report keeps every retrieved item and page, with the cited ones marked.
Every step emits a trace event (start, plan, delegate, tool, findings, budget, report) with the running spend; the page will draw those.
Not checked: any real model. The scripted model gives what the test says, so the tests prove the rules, not that a real model follows the prompts (commit 9).

### 9. The worker, the prompts and the first real run

The worker (`analyze/research/worker.ts`, started by `pnpm analyze:research`, compose service `research`) claims a run like a lookup, appends every trace event to the row's `steps` with the money so far, renews its lease on each event (a run lasts minutes), stops when the API cancels, and finishes with the report. A run whose worker died is taken over and starts again, with what the first attempt spent taken off the cap. Eight integration tests on the throwaway Postgres.
Two prompts, `research-orchestrator.v1.md` (plan, delegate, write a report with four headings; never use what you remember about a recent event; web results are titles and short descriptions, not pages) and `research-searcher.v1.md`.

**First real run** (`analyze/experiments/research-trial.ts`, read only, cap $0.10), the METR question from the first lookup. Two attempts, $0.056 spent on the first (it crashed) and $0.068 on the second:
- *Attempt 1 crashed*, and that is the useful part: the hosts pinned for DeepSeek answer 404 to `tool_choice: "none"` ("No endpoints found that support the provided 'tool_choice' value"). A scripted model cannot find that. The fix: the last turn of a searcher sends no tools at all.
- *Attempt 1 also showed where the money goes*: one searcher made 8 web searches, and Brave is $0.005 a search while a whole model turn of the cheap model is a fraction of a cent. So a searcher now has a limit of 4 tool calls in all (the design said 4; the loop had counted turns).
- *Attempt 2 worked end to end*: plan, three parallel searchers, then the main model **read the findings, saw that our items were about a different METR report** (the Anthropic R&D investigation) and delegated a fourth, targeted search before writing. $0.068, 78 s: main model $0.019, searchers $0.004, **Brave $0.045 (66%)**. 30 items and 22 web pages shown, 5 and 7 cited, no citation removed.
- I read the report against the cited items: The Verge of 7 Nov, the Reddit posts and the 4chan post say what the report says they say. The report keeps what we have apart from what the web adds, and says that no collected item has the time-horizon figures. **Not verified:** what the web descriptions really support. The report says METR "cautions that estimates above 16 hours are unreliable" citing two pages whose stored descriptions I saw only in part. A model reading a snippet may say more than the snippet does; `fetch_page` (not in v1) is the real fix, and a check of web claims against their descriptions belongs in the gold-question set.
One question, one run: it shows the design works, not how well. The quality numbers come from the gold questions (next).

### 10. Scoring and the gold questions (built, not run)

What can be said about a report without a model or a person, in `analyze/research/score.ts`: the share of its sentences that carry a citation, the citations the model invented (the loop already took them out and counts them), items and pages shown and cited, and, when an analyst gives the ids an answer must find, how many of those the run found and cited. This is what "accurate" can mean mechanically: *sourced* and *found what it should*. Whether it is *right* still needs a person to read it; the runner writes the reports to a file for that.
`analyze/experiments/research-gold.ts` runs a file of questions one after another with the real models and prints a table. It **refuses to run without `--budget`** and refuses if the caps add up to more; `--dry` lists what would run. One question is in the file so far, the METR one; the rest need an analyst, because a gold set made up by the model that is being tested proves nothing. Nothing was run for real in this commit (a batch of 8 would be about $0.55).

### 11. The API: /research

Four routes like the lookups' (start, list, read, cancel), for analysts and above. What is different, and why:
- **The trace is part of the answer.** `GET /research/:id` returns `steps` while the run is still working, so the page that polls it every 2 seconds can draw the plan, the searches and the money as they happen. The trace has a typed shape in `api/contract.ts` (a discriminated union, one kind per event of the loop), so a change to the loop that the page does not know about fails loudly instead of drawing nonsense.
- **The cap is chosen from a list** (0.10, 0.25, 0.50), not typed: nobody can ask for a $50 run by a slip or on purpose.
- **At most 3 runs queued or working at once**; a fourth request gets a 429. One run costs cents, so this is not about the bill (the daily cap handles that) but about one person queueing twenty. The check and the insert are one SQL statement, so two requests at the same moment cannot both pass it.
- Cancelling sets the status; the worker stops at its next step (it checks before every model turn and tool call), so what was already spent stays spent.
Checked: 7 route tests over HTTP with a fake store (roles, defaults, the cap list, bad input, 429, cancel), the access table, and 3 tests of the real store on the throwaway Postgres.

### 12. The page: Ask → Research

A third tab on Ask (`/ask?mode=research`) and a page per run (`/ask/research/14`, an address that can be sent). The form has a question, a period and the most the run may spend (0.10, 0.25 or 0.50). The run page is the part to screenshot:
- **A spend meter** (`$0.068 of $0.25`) that fills as the run goes, and a cancel button while it runs.
- **How it searched**, open while the run is live and folded when done: the plan the main model wrote, then one block per search with the question it was given, each tool it called (our items or the web, the query, how many it found), and what it found, folded. The searches run at the same time, so their events arrive mixed; the page gathers each under the search it belongs to.
- **The report**, with numbered links to the sources: `[1]` jumps to the web page or the item it names, and "Used in the report" lists them in the order the report numbers them, our items and web pages together. Everything else the model was shown is folded under "Also shown to the model", so a miss can be looked for. A report that was cut short says it is partial; citations the model made up and the loop took out are counted ("1 citation ... was taken out").
Reuse: the report is read with the lookup's helpers (headings, lists, citation marks; `w` added for web pages), and the item cards are the lookup's. The page polls every 2 seconds as the lookup page does.
**Seen in a browser, with a fake API** (the mock source plus a fake research store, not a real worker): a finished run, a partial one and a run that advances over time; the list on the tab; the trace folded and open. The live view was looked at once, at its first state (queued, the plan, the meter at $0.004); the later states of the poll were not watched. Not seen: a phone-width screen, dark mode, a failed run.
The proxy (`frontend/lib/forward.ts`) lists the paths it passes on; `/research` is added, with its test: the lookup page once got a 404 because this was forgotten.

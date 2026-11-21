# Deep research (the Research page)

Written 2026-11-13. Status: **built 2026-11-13 and extended since (discussions, supervised sessions, the workspace, `read_item`: see the log, entries 14 to 25); the code is committed on local `main`, and what is deployed is in docs/status.md. Not reviewed by a second person.** The decisions listed below were made with the user on 2026-11-13; the section "Proposed design" is still a proposal.

## Goal

**To get accurate data and reports on fresh events.** We use what we collected (the kept items, their summaries, scores and places) together with what web search has for
us, so that a report on a recent event is accurate and says where each claim comes from.

Why it is needed: our main reports, the daily and the weekly, are built on **fixed categories**. Whatever falls outside them, or falls between them, is not represented
accurately, or not at all. This tool starts from a question instead of a category, so we can explore subjects the fixed reports do not cover well, as they happen.

Example: "how did the METR story evolve, who pushed it, and what is public that we do not have?". The tool plans sub-questions, searches **our store and the live web**
several times, and writes a report where every claim cites an item id or a URL. It is the multi-step version of Event lookup (`event-lookup.md`): that one retrieves
once and calls the model once.

What "accurate" means here (checked, not assumed): a claim cites something that was really retrieved (citations are checked in code); what comes from our collected data
is told apart from what comes from the web; and what is missing or disputed is said, not smoothed over. Measured on a set of gold questions (commit 9), not by feel.

## Decisions

1. **Sources:** our collected items and web search (Brave).
2. **The page:** shows the plan, then each step as it runs, with the money spent so far and a cancel button. It checks for news every 2 seconds, like lookups.
3. **Cost:** every run had a dollar limit the user picked (0.10, 0.25 or 0.50); at the limit it stopped and wrote a report marked "partial". **Removed 2026-11-16:** new runs have no money limit (`cap_usd` is null, the form has no choice and the page shows only what was spent). What still limits a run is structural: at most 5 rounds, 3 searches at once, 5 tool calls each. The app's daily budget cap (the ledger) is untouched. Runs made before keep their cap.
4. **No framework:** we write the loop ourselves, on `analyze/lib/openrouter.ts`. Why, below.
5. **Two levels:** one main model plans and writes the report; it hands each sub-question to a searcher, and several run at once.
6. **Its own worker:** so a long run does not hold up lookups.

## Why we roll our own loop

We decided to roll our own instead of using a framework because:

- **All our model calls already go through one file**, `analyze/lib/openrouter.ts`, which counts the cost, keeps the spend ledger and applies the error rules. A framework would call the models its own way, and we would have to rebuild all of that around it. The dollar limit per run, which we need, is the part frameworks do worst.
- **The loop is small.** One main model, a few searchers, three tools. Frameworks pay for themselves when there is state kept across sessions, a person approving steps, or agents that hand work to each other. We have none of these (about 0.5 of 3).
- **The options were not a good fit.** Python ones (smolagents, Pydantic AI) mean a second runtime next to our TypeScript, and smolagents has had no release since May. LangGraph.js is healthy but brings more than we need. The Vercel AI SDK changed its agent API between versions 5 and 6 and reports cost per step in a way we would have to add up ourselves. The LlamaIndex TypeScript packages are archived. (Checked 2026-11-13.)
- **The teams that built these tools mostly do not say which framework they used.** Their lessons are about design: keep it shallow, no separate planner, no searcher per query, write the report in one go. That is design we can do ourselves.

**We would look again if:** a step waits for a person (plan approval), a run has to resume after a crash or take follow-up questions, or the searchers start sharing state. LangGraph.js would be the first one to look at. To keep that easy, the tools are plain functions with zod schemas and the loop sits behind one small interface.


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
analyze/research/   tools.ts, loop.ts, cite.ts, worker.ts (claim, lease, run); the entry point is analyze/research-run.ts, as the other workers'
analyze/prompts/    research-orchestrator.v1.md, research-searcher.v1.md (loadPrompt reads only this folder, so the prompts stay with the others)
analyze/experiments/ research-trial.ts (one real run, read only), later the gold questions
analyze/lib/        openrouter.ts (+ callTools), find-items.ts (retrieval shared with lookup), spend.ts: shared, stay where they are
store/schema/asks.ts   research_runs, next to lookups (migration 0021)
api/research.ts, frontend/ask/Research*.tsx   follow the layer folders as lookups does
```

A separate package was considered and left for later: it would need the ledger and the retrieval behind interfaces, for a benefit nobody has asked for yet.

### Tools the searchers get

| Tool | What it does | Exists today |
|---|---|---|
| `search_items` | vector + word search over kept items, with a day window | yes (`analyze/lib/find-items.ts`, `lookup.ts`: `mergeHits`, `collapseCopies`); the word search uses a stored, indexed column (migrations 0026, 0028) |
| `web_search` | Brave search: titles, addresses and short descriptions, not the page | yes (`analyze/lib/brave.ts`) |
| `search_discussions` | raw Reddit posts, tweets and the opening posts of 4chan threads, by words; a claim, never a fact | yes (2026-11-16, log entry 14) |
| `read_thread` | the thread under a discussion post | yes (2026-11-16) |
| `read_item` | the text of one of our items a search already found (the fetched article page, or the post or tweet itself), clipped to 6,000 characters; it refuses a key the run does not have | yes (2026-11-20, log entry 19). It replaces the idea of a `get_item` |
| `fetch_page` | the text of any web address | **not built.** A web claim still rests on a result's short description. (The article text service stores the page text of our own news items, which is what `read_item` reads.) |

### Rows and trace

A `research_runs` table (like `lookups`): question, cap, status, plan (json), steps (json: one entry per step with tool calls, items, cost), report, spend, timestamps.
The worker is **its own** (`pnpm analyze:research`, a compose service): the asks worker does one job at a time with a 20-minute hang watchdog, so a run of minutes would block lookups that someone is waiting for. The trace the page draws is just `steps` read back, so the same data gives the live view, the saved run, and the logs for evals.

## Cost (first real run, 2026-11-13)

Event lookup is about $0.02 (one call, ~10k tokens in). One research run on the METR question, cap $0.10, `openai/gpt-6-sol` for the main model and `deepseek/deepseek-v4-flash` for the searchers: **$0.068 and 78 seconds**, 4 searches, 30 items and 22 web pages shown to the model, 5 and 7 of them cited, no citation invented.
By what: the main model $0.019, the searchers $0.004, **Brave $0.045 (66%)**, the query embeddings under $0.001. The models are cheap; the web search is the cost. So the loop limits tool calls per searcher (4), not only dollars: the first attempt let one searcher make 8 searches, and the cap would have been eaten by Brave alone. One run is not a measurement of the spread; the gold questions (commit 10) give more.

## Not decided yet

- From the write-ups, to test on a few real questions: pass raw search results to the model with linear history (Onyx) or distill each tool output into a short note (Tavily). (Plan as part of the orchestrator's own context is decided above.)
- Citations checked in code, not by a model (mcp-agent: "if we can check it deterministically, do it in code"). Already the plan for `[n12]` and `[w3]`.
- Which models for plan / search / synthesize (cheap for the first two is the plan; to check against the eval set).
- Whether `fetch_page` is in v1 (without it the web part only has snippets).
- Prompt-injection: web pages and items are untrusted text; the prompts must say so, and tools must be read-only (they are).
- What the blog post and the screenshot show: the live trace of one real question, plus a hand-drawn board (as `twitter-ask.html`).
- A gold set of questions to compare loop designs (shares the eval set planned for stage 1 and retrieval).
- Contributors: a short README section, "add a tool" and "add a step", pointing at the registry.

## Built, and not

Built in 12 commits (the log has one entry each): this design; one request path in `openrouter.ts`; `callTools`; `research_runs`; the item search shared with lookup; the tools; the loop and the citation check; the worker, the prompts and the first real run; scoring and the gold runner; `/research`; the Ask → Research page.
Built since (the log has the details): the discussions tools (14), supervised sessions (16, [research-session.md](research-session.md)), no money limit on new runs (18), `read_item` (19), the list of what each key is (20), the speed work (21), and the workspace page (22).
Also built: export of a finished report as markdown, and editing it with the citations checked again (entry 23); questions about a run answered from the report and the sources, without a new search (entry 24); an agent a person sends to find something out, whose findings go to the main agent or become leads (entry 25).
Not built: `fetch_page` (web claims rest on a result's short description), fact-checking a whole document, plan approval, a limit per person, more than one gold question (an analyst has to write them). Not measured: the quality of the reports over many questions, and what `read_item` and the key list change in cost and quality (they have been tested with fakes, not in a real run).

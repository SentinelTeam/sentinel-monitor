# Deep research: what to read, in what order

For understanding every part well enough to write about it, change it, and explain it to the team. Line numbers are as of 2026-11-14 (the rows added on 2026-11-20 are as of that day) and drift as the code changes; the names to search for are in the "Look at" column. Tick a row when you can answer its question without looking.

The whole thing in one paragraph (to say out loud): an analyst asks a question; the API writes a row in `research_runs`; the research worker takes it, and runs a loop where a main model plans and hands sub-questions to searchers; the searchers call two tools (our kept items, the web) and write findings; the main model writes the report; the code checks every citation against what was really retrieved; the page shows the plan, the searches, the money and the report as they happen. The loop is about 250 lines of plain TypeScript, there is no agent framework, and the dollar cap is checked in the code between model calls.

## 1. The why (15 min)

| ☐ | File | Look at | You can answer |
|---|---|---|---|
| ☐ | [docs/designs/deep-research.md](deep-research.md) (102) | Goal, Decisions made, Why we roll our own loop | Why does this exist next to the daily report and Event lookup? Why no framework, and what would make us use one? |
| ☐ | [docs/designs/deep-research-log.md](deep-research-log.md) (105) | One entry per commit | What went wrong in the first real run, and what did it teach? (This is also the raw material for the blog post.) |

## 2. What the models are told (10 min, the fastest way to understand the behaviour)

| ☐ | File | Look at | You can answer |
|---|---|---|---|
| ☐ | [analyze/prompts/research-orchestrator.v1.md](../../analyze/prompts/research-orchestrator.v1.md) (36) | The numbered steps, the report headings, the rules | What does the main model do, in what order? Why "do not use what you remember"? Why must every sentence end with keys? |
| ☐ | [analyze/prompts/research-searcher.v1.md](../../analyze/prompts/research-searcher.v1.md) (16) | The five tools (`search_items`, `web_search`, `search_discussions`, `read_thread`, `read_item`), "Not found:" | What does a searcher return, and what is it forbidden to claim from a web result? |

## 3. The heart (45 min)

| ☐ | File | Look at | You can answer |
|---|---|---|---|
| ☐ | [analyze/research/loop.ts](../../analyze/research/loop.ts) (308) | `runResearch` (line 87); `reserve` and `canSearch` (106); `modelTurn` (113, the trace entry of every model turn); `runToolCall` (146); `search` (176); `delegateTool` (211); the `for (let round…)` loop (253) | How is the dollar cap enforced, and why is a reserve kept? What stops a run: the cap, the round limit, a cancel? What happens when one searcher's model gives bad answers? Why do searches run at the same time, and what stops them when the run ends? |
| ☐ | [analyze/research/tools.ts](../../analyze/research/tools.ts) (353) | `defineTool` (43); `Evidence` (19); `ToolDetail` (27, what a tool tells the trace); `researchTools` (137), with its five tools: `search_items` (142), `web_search` (176), `search_discussions` (227), `read_thread` (284), `read_item` (320) | What is a tool here? What does the model see when it sends bad arguments? What is `Evidence` for? Why is a web search failure told to the model but a database error thrown? |
| ☐ | [analyze/research/cite.ts](../../analyze/research/cite.ts) (92) | `cleanReport` (35) | What exactly is checked, and what is not (it checks that a key was retrieved, not that the source says what the sentence says)? Why may a `[d4]` stand only in the section for what people say? |
| ☐ | [analyze/research/sources.ts](../../analyze/research/sources.ts) (73) | `describeKey` (27), `describeSources` (41), `keysListed` (63) | After each round the main model gets one line per key the findings name (kind, source, date, title). Why? (A searcher can put `[n12]` after something that came from a discussion `[d4]`, and the main model never sees the evidence.) What does it not catch? (A wrong news key on a claim.) Why does `keysListed` read the saved conversation? |
| ☐ | [analyze/research/score.ts](../../analyze/research/score.ts) (59) | `scoreRun` (37) | What can be measured without a person, and what cannot? |

## 4. Talking to the model (20 min)

| ☐ | File | Look at | You can answer |
|---|---|---|---|
| ☐ | [analyze/lib/openrouter.ts](../../analyze/lib/openrouter.ts) (249) | `chat` (61); `callJson` (120, the older one, short); `callTools` (206) | What does `chat` do that every call needs (retries, who is blamed, cost)? How does a tool call travel in both directions? Why does a final turn send no tools at all? |

## 5. The worker and the table (25 min)

| ☐ | File | Look at | You can answer |
|---|---|---|---|
| ☐ | [analyze/research/worker.ts](../../analyze/research/worker.ts) (143) | `claim` (23); `researchOnce` (70); `work` (82) | How does a run get claimed, and what if the worker dies? How does the trace reach the page? What counts as a bad answer, and what does not? |
| ☐ | [analyze/research-run.ts](../../analyze/research-run.ts) (58) | The loop and `stop` | Why is this a separate process from the asks worker? |
| ☐ | [store/schema/asks.ts](../../store/schema/asks.ts) | The `research_runs` table, from line 115 | Which column holds the trace, and which says the report was cut short? |
| ☐ | [analyze/lib/find-items.ts](../../analyze/lib/find-items.ts) (193) | `SearchDetail` (88); `findItems` (104) | How are our items found (vectors and words, merged)? What does each stage report for the trace (the bar, the copies collapsed, how each item was found)? Why is it shared with Event lookup? |
| ☐ | [analyze/lib/find-talk.ts](../../analyze/lib/find-talk.ts) (435) | `searchTalk` (214); `bounded` (78, the time limit); `readThread` (262) and its three cases: `redditThread` (268), `tweetThread` (369), `chanThread` (395) | How are posts nobody reviewed found (words only, no vectors), and why is Reddit searched by subreddit ids and 4chan only in opening posts? What does a thread give for each source, and what is missing for tweets? Why does a slow source not fail the search? |

## 6. The API and the page (30 min)

| ☐ | File | Look at | You can answer |
|---|---|---|---|
| ☐ | [api/research/store.ts](../../api/research/store.ts) (609), [routes.ts](../../api/research/routes.ts) (260) | `dbResearch.create` in the store; the router in routes | Why a limit of three runs at once, in one SQL statement? (New runs have no money limit since 2026-11-16: what still limits a run?) How does cancelling work? |
| ☐ | [api/schemas.ts](../../api/schemas.ts) | The "research" section from line 369 | Why is the trace a typed union? |
| ☐ | [frontend/ask/research.ts](../../frontend/ask/research.ts) (145) | `traceBlocks` (49); `modelLine` (106); `detailLines` (119) | How are events from searches that run at the same time put back under their search? How does the page tell the vector search from the word search? |
| ☐ | [frontend/ask/ResearchDetail.tsx](../../frontend/ask/ResearchDetail.tsx) (332) | The polling `useEffect`; `Trace` (178) and its "Show internals" switch; `ToolInternals` (237); `Answer`; the `used` list | How does the page stay live? How are sources numbered, and why are items and web pages one list? |
| ☐ | [frontend/ask/ResearchWorkspace.tsx](../../frontend/ask/ResearchWorkspace.tsx) (381) | `LENSES` (26, the views on the left); `ResearchWorkspace` (46); `Message` (275, one item of the conversation) | What is on each side? Where does the conversation come from? (Not stored: `threadOf` in `research.ts` draws it from the trace, the leads and the commands.) Why is the view in the address (`?view=`)? |
| ☐ | [frontend/ask/panes.tsx](../../frontend/ask/panes.tsx) (133) | `usePanes` (25) | What are the three modes, what is kept in the browser, and why is the saved layout read after the first render (and not while rendering)? |
| ☐ | [frontend/ask/ResearchNew.tsx](../../frontend/ask/ResearchNew.tsx) (258) | `ResearchNew` (22); `HowItWorks` (224) | How does a question go from `/research` to `/research/<id>`? Where is the old page, and how is it reached (`?classic=1`)? |
| ☐ | [frontend/ask/ResearchForm.tsx](../../frontend/ask/ResearchForm.tsx), [ResearchHome.tsx](../../frontend/ask/ResearchHome.tsx), [ResearchOnePage.tsx](../../frontend/ask/ResearchOnePage.tsx) | | How does a run go from the form to its own page? |

## 7. Tests are the specification (30 min)

Read the **test names** first (they are sentences), then the bodies of the ones you doubt.

| ☐ | File | You learn |
|---|---|---|
| ☐ | [analyze/tests/research-loop.test.ts](../../analyze/tests/research-loop.test.ts) (323) | Every rule of the loop, run with a scripted model: money, limits, cancel, bad tool calls. How an agent is tested without paying |
| ☐ | [analyze/tests/research.int.test.ts](../../analyze/tests/research.int.test.ts) (194) | The worker on a real database: lease, takeover, cancel, bad answers |
| ☐ | [analyze/tests/research-tools.test.ts](../../analyze/tests/research-tools.test.ts), [research-cite.test.ts](../../analyze/tests/research-cite.test.ts), [research-score.test.ts](../../analyze/tests/research-score.test.ts), [api/research/tests/routes.test.ts](../../api/research/tests/routes.test.ts) | The tools, the citation check, the scoring, the routes |

## 8. Running it for real (15 min)

| ☐ | File | You learn |
|---|---|---|
| ☐ | [analyze/experiments/research-trial.ts](../../analyze/experiments/research-trial.ts) (37) and [research-common.ts](../../analyze/experiments/research-common.ts) (50) | How one real run is made and printed; this is what produced the numbers for the blog |
| ☐ | [analyze/experiments/research-gold.ts](../../analyze/experiments/research-gold.ts) (106), [research/README.md](../../analyze/experiments/research/README.md) | How questions are scored, and why a person has to write them |
| ☐ | [analyze/research/README.md](../../analyze/research/README.md) (42) | How to add a tool, how to test |

## Questions that should be answerable at the end (for the blog and the team)

1. Why a hand-written loop, and what would change that?
2. How does a run stop? (cap, rounds, cancel, a failed model: say what each does to the report.)
3. What does "accurate" mean here, and what does the code check versus not check?
4. Where does the money go, and why was the first real run's answer "Brave, not the models"?
5. What can go wrong that the tests cannot see? (the real model's behaviour, web claims beyond a snippet.)

When you change something in these files, tell me and I will update this list (new files, moved functions, line numbers).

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

A third tab on Ask (`/ask?mode=research`) and a page per run (`/ask/research/14`, an address that can be sent). (Since 2026-11-16 Ask is called Research and this is its main tab, at `/research` and `/research/14`: log entry 17.) The form has a question, a period and the most the run may spend (0.10, 0.25 or 0.50). The run page is the part to screenshot:
- **A spend meter** (`$0.068 of $0.25`) that fills as the run goes, and a cancel button while it runs.
- **How it searched**, open while the run is live and folded when done: the plan the main model wrote, then one block per search with the question it was given, each tool it called (our items or the web, the query, how many it found), and what it found, folded. The searches run at the same time, so their events arrive mixed; the page gathers each under the search it belongs to.
- **The report**, with numbered links to the sources: `[1]` jumps to the web page or the item it names, and "Used in the report" lists them in the order the report numbers them, our items and web pages together. Everything else the model was shown is folded under "Also shown to the model", so a miss can be looked for. A report that was cut short says it is partial; citations the model made up and the loop took out are counted ("1 citation ... was taken out").
Reuse: the report is read with the lookup's helpers (headings, lists, citation marks; `w` added for web pages), and the item cards are the lookup's. The page polls every 2 seconds as the lookup page does.
**Seen in a browser, with a fake API** (the mock source plus a fake research store, not a real worker): a finished run, a partial one and a run that advances over time; the list on the tab; the trace folded and open. The live view was looked at once, at its first state (queued, the plan, the meter at $0.004); the later states of the poll were not watched. Not seen: a phone-width screen, dark mode, a failed run.
The proxy (`frontend/lib/forward.ts`) lists the paths it passes on; `/research` is added, with its test: the lookup page once got a 404 because this was forgotten.

### 13. Show internals: what happens inside a run

The trace showed *what* a run did (the plan, each search, what it found). It did not show *how* a search found it, or what each model turn did. That is what you want when a report looks wrong: was it the retrieval or the model? So the trace now also records, always (it is a few numbers per step), and the page shows it behind a **Show internals** switch:
- **Each model turn**: who (the main model or a searcher), which model, how long, tokens in and out, the cost, and how many tools it asked for.
- **Each `search_items` call, stage by stage**: the query turned into a vector (and how long that took); the vector search (how many nearest, from what similarity down to what); the word search (the words it looked for, how many matched); the merge (the similarity bar used and how many items passed it, copies of one headline merged, how many were returned); and for every returned item whether it was found by meaning, by words, or both, with its similarity.
- **Each `web_search` call**: the time, and which sites the results came from.
How it was built, and a decision worth saying in the post: the retrieval code (`findItems`) takes an optional listener and calls it once with the numbers of each stage, so the search itself does not change and the lookup, which does not pass a listener, is untouched. The bar the merge applied used to be computed inside `mergeHits`; it is now one small function, `similarityBar`, that both `mergeHits` and the trace use, so the trace cannot show a bar the search did not use. A tool reports its details through a callback the loop hands it per call, so the loop can attach them to the right search even when three searches run at the same time.
A run made before this was recorded has none of it; the page says "no details were recorded for this call" instead of failing. Nothing about the database changed (the trace is a JSON column).
Checked: 3 new tests of the retrieval stages on a real database (the numbers of each stage, how an item was found, nothing found), tests of the tools' details, of the model turns and tool details in the trace, of the API contract, and of how the page groups and words them; and in Chrome against a fake API (the switch off shows nothing new; on shows the model turns and the stages). Not checked: a real run with a real database and model (the first one is yours), phone width, dark mode.

### 14. Discussions: reading what people wrote, and following a lead

Until now a run only saw what stage 2 kept (summaries of items that matter) and the web. What people *say* about an event (opinions, reactions, a commenter who spots something) is exactly what stage 1 throws away, so a run could not see it. Decided with the analyst: those posts go in a **separate, unreviewed** part of the report, and the agent may read a thread and chase what it finds in more rounds.

- **Two new tools for the searchers.** `search_discussions` finds raw posts by words (Reddit posts, tweets, the opening posts of 4chan threads), optionally limited to one source or to the subreddits filed under a topic (`"ai"`). `read_thread` opens the thread of a key it got: a Reddit post with its best scored comments, a tweet with the tweets it answers and those that answer it, a 4chan thread's posts. Each post and each comment gets a key `[d1]`, `[d2]`, ... and is marked UNREVIEWED in what the model reads.
- **Posts that stage 2 kept are left out** of `search_discussions`: `search_items` already has them, with a summary.
- **Following a lead.** A searcher now ends its findings with `Worth following:` lines (a claim, name or event it could not check). The main model reads them and, if one would change the answer, delegates it as its own sub-question that asks for the check in our items and on the web. One more round was allowed (`maxRounds` 4 → 5) and one more tool call per searcher (4 → 5).
- **A rule enforced in code, not asked of the model.** A `[d..]` may stand only in the section "What people are saying (unreviewed)"; anywhere else `cleanReport` takes it out and counts it (`misplaced`), and the page says so. A claim from a discussion that a kept item or a web page confirms is written in the normal sections with that source's key. The page shows the section in a dashed box of its own, and the discussion posts in the source list with an "unreviewed" tag.
- **Why words and not vectors.** A raw post has no vector (only kept items are embedded), and what this is asked for is a name, a claim, a lead. Embedding every post would cost money and storage for little.
- **What was measured on the real data** (2026-11-16, read-only): a week has 144,000 Reddit posts (28,000 in the AI subreddits), 37,000 tweets and 307,000 4chan posts. So Reddit is searched only in subreddits filed under a topic, by their ids (the database then uses its index on subreddit and date), and 4chan only in opening posts (about 7,000 a week; the replies come with `read_thread`). Each source has a time limit of 45 s, after which it is left out and the model is told ("took too long and is missing"). **It is still slow:** a search took 20 to 40 s (the plan reads the posts from disk, 8,500 pages, and a text search with no index has to read them), and cold it can pass the limit. Quality was good: for "Anthropic IPO OpenAI" it returned the Reddit and tweet posts you would expect. The fix is a text-search index (GIN) on the three tables, which is a change to the live database and has not been made: it needs a decision.
- **Checked:** 9 tests of the discussion tools (keys, the same post keeping its key, the window, source and scope, nothing found, a failure told to the model, the details for the trace), 3 of the citation rule, 1 of the whole loop (a searcher reads discussions and a thread, its lead is followed in a second round, a discussion key in the answer is taken out), 12 on the throwaway Postgres (the search across the three sources, scope, the two-word rule, kept items left out, opening posts only, the best scored comments, a tweet's thread, a 4chan thread, the time limit), and the frontend helpers. In a browser with a fake API: the section, the source cards and the trace lines. **Not checked:** a real run with real models (it costs money), and how good the leads it follows are.

### 15. A proposal: a person steering a run (nothing built)

The user wants to step in during a run: follow or drop a lead, ask a follow-up, run a search with their own words, pin results, then let the agent go on or write the report. Written up in [research-session.md](research-session.md), with four screens in a Claude Design canvas.
- **Decided:** a *session on shared state*, not a single pause point; automatic mode (today) and supervised mode (stops after each round); and no framework for it for now. The first design doc said we would look again at LangGraph "if a step waits for a person, a run has to resume after a crash or take follow-up questions": all three are now true, so we looked. It would give pausing, checkpoints and state editing, but the screens must read and edit leads, evidence and pins as real rows, so we would keep our own tables and have two copies of the state. What it replaces is about 300 lines of loop and a saved snapshot.
- **Proposed first slice:** save the loop's state after each round (also fixes a worker that dies: today the run starts again), a `waiting` status, structured leads, `follow_lead`, `drop_lead`, `continue`, `write_report`.
- **Blocker for the second slice:** a person's own `search_discussions` would take 20 to 40 s on the real data; the text index (entry 14) should come first.

### 16. Slice 1 of the research session is built (not committed)

Direction B of the Claude Design handoff, for the waiting state. See [research-session.md](research-session.md) for what is built and what the design review changed.
- **Checked:** unit tests of the loop (a supervised run waits and saves; carries on with the choices; writes the report on request; an automatic run saves and does not stop; the leads are read from the findings), of the API routes, of the page helpers; integration tests on the throwaway Postgres (a session waits and is not claimed, goes on when told with its commands applied only after the round is saved, writes the report, a failed round returns to waiting and does not start by itself, a week-old session is closed, a run whose worker died carries on from its saved state); in a browser against a fake API (the choices, the rail with "you · undo", Start round 2, the session waiting again with the earlier leads' outcomes).
- **Not checked:** a real run with real models and a real worker; the quality of the agent's suggestions; the screen at phone width; what happens when two people open the same session.
- **Decisions worth the post:** the person's commands are *applied* only when the round they started is saved, so a worker that dies in the middle finds them again; a session that fails a round goes back to waiting instead of failing, because the person's choices are worth more than the round; and waiting costs nothing (no lease, no worker).

### 17. Ask becomes Research

Research is now the main subject of the page that was called Ask. The user's idea (2026-11-16); decided with the supervised sessions in mind, since a session is something you come back to.
- **The nav says Research** (`/research`), and its first and default tab is Research. The other two tabs are smaller tools with new names: **Quick lookup** (was Event lookup, `?mode=lookup`) and **Tweet lists** (was the Twitter list ask, `?mode=tweets`). The pages of one run are `/research/14`, `/research/lookup/14` and `/research/tweets/14`.
- **The old addresses keep working**: `next.config.ts` sends `/ask`, `/ask?mode=research`, `/ask?mode=list`, `/ask/research/14`, `/ask/lookup/14` and `/ask/14` to the new ones (a temporary redirect). One is not tidy: `/ask?mode=research` becomes `/research?mode=research` (Next passes the query on), which shows the right page.
- **Sessions waiting for a person are listed first** on the page, above the earlier runs.
- **Not renamed:** the folder `frontend/ask/` and the API's `/twitter/asks` and `/lookups`; renaming them is churn with no gain for anyone who uses the site.
- **Checked:** the redirects with curl, the nav, the tabs, the form, the list and the three run pages in a browser against a fake API; typecheck and the unit tests. **Not checked:** the page behind the real login and proxy (the dev run has the login off).

### 18. The money limit is removed, and the tabs are hidden

The user (2026-11-16): hide the tabs for now, hide the money limit, and remove the money limit for any operation.
- **The tabs** (Research, Quick lookup, Tweet lists) are hidden by one constant, `SHOW_TABS` in `frontend/ask/ResearchPage.tsx`. The other two are still at `?mode=lookup` and `?mode=tweets`.
- **No per-run money limit.** `research_runs.cap_usd` may be null (migration `0023`, one `DROP NOT NULL`) and new runs have null: the form has no "Up to $" choice, `POST /research` refuses a `capUsd` like any field it does not know, the loop and the worker skip the reserve and the "cap used up" failure when there is no cap, `canStartRound` looks only at the rounds, and the page shows what was spent and not the limit or a bar. Runs made before keep their cap and it is still enforced. The scripts for trials (`research-trial.ts`, `research-gold.ts`) keep their own budget: they spend real money from a terminal.
- **What still limits spending:** at most 5 rounds, 3 searches at once, 5 tool calls each (and 5 delegations a turn), at most 3 runs queued or working at once, and the app's **daily budget cap** (`overBudget`: the worker takes nothing when the day's ledger is over it). Nothing else did, per operation, before: lookups and tweet asks have no cap either (the tweet ask shows an estimate).
- **Why it deserves care:** a run can now cost whatever 5 rounds cost. The first real run cost $0.07; a session that goes on for 5 rounds with 5 searches each could cost several times that (the web search is the dearest part). Worth watching on the first real runs.
- **Checked:** unit and integration tests (a run with no cap goes on however much it has spent, one with a cap still stops, a session can always start another round while rounds are left), and a browser against a fake API (no tabs, no cap choice, no bar, no "of $"). **Not checked:** a real run.


### 19. `read_item`: a searcher can read what an item says, not only its summary

Found in a review (2026-11-20): every source table has a `body`, and for news `collect/news_text` replaces it with the fetched page text (`text_status = 'fetched'`), but a searcher saw only the title and the summary a model wrote. So a report could not say what our own source says, and a number in a summary was repeated without being checked.
- **The tool.** `read_item` takes `{ key }` (n12, p3, c9, t5, x7) and returns the header and title of the item, then its own text, whitespace collapsed and clipped to `RESEARCH.itemBodyChars` (6,000 characters, about 1,500 tokens). It says where the text comes from: the article page (fetched), the text the collector saved (`kept`, or `failed` when fetching the page failed, so it may be a snippet), or the text as its author wrote it (a post, a comment, a tweet). An item with no text says so.
- **No new reach.** It refuses a key that is not in this run's evidence (the same way `read_thread` refuses an unknown discussion), so it can only read what a search already found. The text is labelled untrusted in the output, like the other tools' results.
- **How.** `readItemText(key)` in `analyze/lib/find-items.ts` reads the row by its `analyzable_items` id; the tool takes it as `deps.readItem` so the tests need no database. The searcher prompt says when to use it: before reporting a number, name, attribution or quote from an item. The trace shows it as "text of [n12]".
- **What it costs, and what is not known yet.** Each call is up to about 1,500 tokens of input on the cheap searcher model, and counts against its 5 tool calls. Whether searchers use it well (too often, or never) and whether reports improve is **not measured**: rerun the Binance question of the review and compare cost and the findings. `analyze/experiments/research/omission-check.sql` shows where a fact is lost between the evidence, the findings and the report.
- **Checked:** unit tests of the tool (unknown key, a discussion or web key, clipping, fetched / kept / failed news, a tweet, an empty body, an item that is gone, a database failure thrown) and an integration test of `readItemText` on a real database. **Not checked:** a real run.

### 20. The main model is told what each key in the findings is

Found in a review (2026-11-20): the `delegate` tool returns only the searcher's findings text. The main model never sees the evidence, so a searcher that wrote "[n12]" after something a commenter said ([d4]) looked, to the writer, like a news source, and `cite.ts` only checks that a key exists.
- **What changed.** After each round's findings go back, the loop adds one message to the main model's conversation (`analyze/research/sources.ts`): every key the findings name, once, with its kind, source, date and title, one line each (`[n12] news · Reuters · 2026-11-10 · ...`). A discussion is marked "DISCUSSION, a claim and not a fact"; a key the run never retrieved is marked "NOT RETRIEVED: do not cite it". It is capped at `RESEARCH.sourceListChars` (5,000) per message; what does not fit is counted, not listed. The message comes before the next turn, which may be the report or the interim report, and it is kept in the saved conversation, so a resumed session does not get it twice.
- **The prompt.** The orchestrator prompt says a fact in "What happened" must rest on a key whose kind supports it, and a claim that traces only to discussion posts belongs in "What people are saying".
- **What it does not do.** It does not check a sentence against its source (that needs the text: see `read_item`, entry 19), and `cite.ts` is unchanged. It only lets the writer see what it could not see. A searcher that attaches the wrong *news* key to a claim is not caught.
- **Cost.** About 30 to 40 tokens a key, so a round that names 20 keys adds under 1,000 tokens to every later main turn. The main model is the dearest model of the run, so this is worth a look in the cost of the next real runs.
- **Checked:** unit tests of the list builder (kinds, discussion mark, unknown key, cap, no duplicates across a saved conversation) and of the loop (the message comes after the findings, once per key, and the report turn has it). **Not checked:** a real run, and whether the writer uses the list.

### 21. The search gets fast: stored words, accents, and what the meaning search really spends

The first runs with a person steering showed `search_items` taking 18 s on average (word search 14.5 s, meaning search 4.2 s, the query's embedding 2.2 s), and a hand search for "santi pena" found nothing.
- **Words (migration `0026`).** The word search built the text-search vector of every kept item of the last days on each call. The vector is now a stored column (`item_embeddings.search`, a trigger fills it for kept rows) with a GIN index: **about 0.3 s**. Accents (migration `0028`): the stored words and the query are both passed through `unaccent`, and the match used to score a result ignores accents too (`plain()` in `analyze/lib/lookup.ts`), so "pena" finds "Peña".
- **The hand search** is a two-step search (words first, shown at once, then words and meaning together), says how far back it looked ("the last 7 days"), offers "search 30 / 90 days" when little comes back (`days` is an optional field of the search request), and a lead has a "Find items for this lead" button that fills the box.
- **A vector index for the meaning search was tried and rejected.** A partial HNSW index was 4 to 100 times faster, but on 7-day windows it lost up to 5% of the true nearest rows, returned fewer rows without any error if `hnsw.iterative_scan` or `ef_search` were not set, and took 107 s to build. The exact scan stays: **79 / 242 / 499 ms for 7 / 30 / 90 days** on a copy.
- **What the meaning search spends (2026-11-20, production, `explain-search.sql`).** The table holds only the kept pool (51,880 rows); every window is a sequential scan from memory: 353 / 427 / 722 ms. A btree index on the kept rows was added and **reverted**: nothing useful to skip. The pages touched grew with the rows that match (about 6 per row): a 512-number vector is 2,052 bytes, just over the 2 KB a row may have before Postgres moves a column out of line, so each vector was fetched from the toast table. Migration `0029` sets `toast_tuple_target = 8160` (instant, new rows only); the old rows need a rewrite (`VACUUM FULL`, or batched updates) at a quiet hour. On a scratch copy that made a 30-day search about 3 times faster (300-440 ms to about 100 ms). **Not applied on production yet.**

### 22. The workspace: the views on the left, the conversation on the right

The pages of a run were a long column of boxes. The new layout (`frontend/ask/ResearchWorkspace.tsx`) is one screen of two sides, drawn first on a design canvas and then built.
- **Left, the views of the run:** Report, Evidence, Leads, Search, Search flow, a link to the tools, and "Expand". The view is in the address (`?view=flow`), so it can be sent to someone.
- **Right, the conversation:** the question, then per round what the agent set out to do, its searches, a summary, and the leads it could not check with Follow, Drop, Check now and Find items. A box adds a lead of your own; "Start round N" and "Write the report now" take the session on. While a round runs it shows what is happening, and a cancel. The conversation is **drawn from what is stored** (trace, leads, commands; `threadOf` in `frontend/ask/research.ts`): nothing new is kept for it.
- **Resizable (`panes.tsx`).** Drag the handle, use the arrow keys (2% a step), double-click or Enter to reset, or let one side take the whole width. The default is 25% views and 75% conversation; the minimums are 220 and 300 px; the choice is kept in the browser (`research.workspace`; an older width in pixels is ignored). On a phone the handle is not shown.
- **`/research` is the same layout:** the past research on the left (just the question of each run, on white), the question asked in the conversation on the right (period, "I steer" or "The agent works alone", Ask), and a run opens at `/research/<id>`.
- **The old pages are still there**, hidden: `?classic=1` (or the browser key `research.classic`) shows them, with "Back to the new layout" on them.
- **Checked:** typecheck, the frontend unit tests, and a headless browser against a copy of the app and a test database (drag, keys, reset, expand and restore, the kept layout, asking a question, the phone width). **Not tried:** starting a round from the page, "Check now" with use and discard, the conversation while a round runs, automatic runs, a very long conversation, the refusal when too many runs are active (the test database has no worker).

### 23. A finished report can be exported and edited

Two items of the 2026-11-20 list of next features.
- **Export.** "Copy as markdown" and "Download .md" under the report (`reportMarkdown` in `frontend/ask/research.ts`, `ReportExport.tsx`): the question, the report with its citations renumbered as the page shows them, a "Sources" list of only the cited ones (a discussion post labelled "What a person wrote, not a fact", a web page "only its description was read"), and a closing line saying a citation shows the model was given a source, not that the source says it.
- **Editing.** `PUT /research/:id/report` and `POST /research/:id/report/restore`; for the person who asked or an administrator, on a run that is done. The text goes through **the same citation rules as the model's** (`recheckReport` in `analyze/research/cite.ts`, which shares `checkCitations` with `cleanReport`): a key the run never retrieved is taken out, a `[d..]` outside "What people are saying" too, and `cited` is worked out again for every item, page and post. The model's text is kept once (`report.original`; a second edit keeps the first original), with who and when (`report.edited`); `removed` and `misplaced` stay what the model's own text had taken out. The save is a compare-and-set on the stored report, so two people editing at once get "changed at the same moment". "Restore the model's text" puts the original back.
- **What editing does not do.** A person can still write a claim and cite a real source for it: the check confirms the key exists, as for the model, not that the source says it. The edit is not re-read by a model. The page has a plain text box (marks such as `[n12]` are typed, with a list of the ones that can be used), not a rich editor, and there is no history beyond the model's version and the latest edit.
- **Checked:** unit tests (the check on edited text, the routes, the messages, the markdown) and integration tests of the store on a real database (original kept once, `cited` recomputed, restore gives back exactly the stored report, someone else refused, an administrator allowed, a queued run refused). **Not exercised in a browser or against a running API by the author.**

### 24. Questions in the conversation

From the 2026-11-20 list: ask something more about a run without starting a new one ("why does source 3 say that?", "which of these claims has only one source?", "make the answer shorter").
- **What it is.** The person who asked the run, or an administrator, writes a question under the conversation: on a finished run, or on a session that waits (next to "Add as a lead"). A worker answers it with **one model turn, no tools** (`analyze/research/answer.ts`, prompt `research-answer.v1.md`), from what the run holds: the report (or the report so far), every source the model was shown, each under its key with what it says, and the earlier questions. **Nothing is searched again** and `read_item` is not used: a question that needs a new search is a new research.
- **Same pattern as "Check now".** A table `research_questions` (migration `0030`), a queued job with a lease, taken by the worker before a check or a run (a person is waiting for it), the cost to the ledger and onto the run's cost. `POST /research/:id/questions` (5 to 500 characters), the questions in `GET /research/:id`. One unanswered question at a time and at most `RESEARCH.answerMaxQuestions` (20) a run, decided in one INSERT.
- **Citations.** The answer goes through the report's check (`checkCitations`): a key the run never retrieved is taken out, and the page says how many. **One difference:** a `[d..]` may stand anywhere in an answer (it has no sections), and the prompt requires "a person wrote …" for it; the page marks such a mark in the warning colour and, on hover, as "What a person wrote, not a fact". The strict alternative (strip every `[d]`) would stop "what are people saying about X?" from being answerable.
- **Context.** Up to `RESEARCH.answerContextChars` (24,000 characters, about 6,000 tokens): the report, then the sources the report cites first, in its order, then the others newest first; what does not fit is counted in the message. The answer is at most `answerMaxTokens` (1,200).
- **Not done.** The questions come after the rounds in the conversation, in the order asked; they are not placed among the rounds by time. A person cannot edit or delete a question. An answer is not saved into the report.
- **Checked:** unit tests of the context, the answer step, the check with `talkAnywhere`, the routes and the page's thread and hover text; integration tests of the store (one at a time, the limit, someone else refused, a waiting session, deleted with the run) and of the worker (answers from the report and the sources, a ghost citation taken out, earlier answers carried, a waiting session untouched, a bad answer, the provider failing, a run gone, the day's budget). **Not checked:** a real model: how good the answers are, whether they stay inside the sources, what one costs (expected: a few cents; one main-model turn over about 6,000 tokens), and the page in a browser.

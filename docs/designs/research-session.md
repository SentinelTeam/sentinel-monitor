# Research session: a person steering a research run

Written 2026-11-16. Status: **slice 1 built 2026-11-16. Much of slice 2 has been built since (2026-11-17 to 19): the search by hand (our items by words, meaning or both, and discussions; with the window it looked in and "search 30 / 90 days"), "Check now" on a lead (use or discard), starring sources, adding a lead of your own, and attaching items to leads. The page is now the workspace of [deep-research-log.md](deep-research-log.md) entry 22. All of it is committed on local `main`; what is deployed is in docs/status.md. This document below is the plan as written on 2026-11-16 and was not rewritten: where it says "not in slice 1", check the code before assuming a thing does not exist. Not built (searched for in the frontend, the API and the loop on 2026-11-20, no trace of them): take over, reopening a closed session, and the leave-out mark.** Claude Design reviewed the screens and sent a handoff ([research-session-handoff/](research-session-handoff/README.md), with HTML prototypes); we build its **direction B, "The order"**. Where this document and the handoff differ, the handoff's README is the newer. Decided with the user on 2026-11-16: the shape (a session on shared state, automatic or supervised), and not using a framework for it. Everything under "Proposed" is open to change. The screens are in a Claude Design canvas, [Research session screens](https://claude.ai/artifact/4R6ZtsqtaVat8BLDQcfnwG) (private to the owner; four boards: waiting after round 1, running a search yourself, the report written from your choices, the states and commands). The doc is the source of truth: the canvas shows how it could look.

## What we want

Today a research run works alone from the question to the report. A person can only watch it and cancel. We want a person to be able to **step in at any point**:

- follow a lead the agent found (go off on it), or drop one;
- ask a follow-up question;
- run a search themselves: pick a tool (our items by meaning and words, discussions, the web, open a thread), give their own words, and see the results;
- say "use this result and this one": pin what the report should rest on;
- let the agent carry on, or write the report now.

Why: the agent's leads are only as good as its judgement, and the person knows things it does not (that a source is junk, that a name is the one that matters). What the person chooses is also the best evaluation data we could have: which leads a human follows and drops, which results they pin.

## Decisions (2026-11-16)

1. **A session on shared state, not a pause point.** A run's state (the rounds, the leads, the evidence, the person's choices) lives in the database. The agent and the person both change it. [deep-research.md](deep-research.md) said we would look at a framework again "if a step waits for a person, a run has to resume after a crash or take follow-up questions". All three are now true, so we looked.
2. **No framework for it (for now).** LangGraph.js gives interrupts, checkpoints and editing the state. But the screens must read and edit leads, evidence and pins as real rows, so we would keep our own tables anyway, and a second copy of the state in a checkpoint is a source of bugs. What it would replace is about 300 lines of loop plus a saved snapshot; the work is the state model and the screens, which no framework supplies. We look again if the control flow grows many branches, or if several different workflows need a human step.
3. **Two modes.** *Automatic* is what we have: the agent works alone to the report. *Supervised* stops after each round and waits for the person. The person picks the mode when starting a run, and can switch a running one to supervised ("take over") at the next round.

## Proposed

### The state

A run gets a `mode` (`auto` | `supervised`), a new status `waiting` (the agent is done with a round and waits for the person), and these parts, kept in the run's row (JSON) or in tables next to it:

| Part | What it is |
|---|---|
| **rounds** | Each round: the sub-questions given to searchers, what they found. The trace already has this. |
| **leads** | Each lead: an id, its text, the keys it came from (`[d2]`), who raised it (agent or person), and a status: `proposed` → `followed` / `dropped` → `done` (a followed lead becomes a search, and when that finishes the lead is done). |
| **evidence** | Every item, web page and discussion post shown so far (what `Evidence` holds now), each with a mark: `pinned`, `dismissed` or neither. |
| **messages** | The main model's conversation, saved after every round. This is the checkpoint: it lets a worker resume a session after waiting, and a run after a crash (today it starts over). |
| **events** | Every command, who gave it and when. The evaluation data, and the audit trail. |

### The commands

A person acts through commands. A command is a row in a queue that the worker applies **at a round boundary** (never in the middle of a round, so there are no races). A command that costs money is counted against the run's cap like any other.

| Command | What happens |
|---|---|
| `follow_lead(id)` / `drop_lead(id)` | Marks the lead. The next round delegates the followed ones; the dropped ones are told to the main model so it does not raise them again. |
| `ask(question)` | A follow-up: a new sub-question for the next round, with all the evidence so far in view. |
| `search(tool, arguments)` | The person runs one of the tools themselves (the agents have five now, including `read_item`; a person searches our items and the discussions by hand), with their own words. The results are added to the evidence with keys, like the agent's, and shown at once. |
| `pin(key)` / `unpin` / `dismiss(key)` | Marks evidence. Pinned evidence is always shown to the model that writes the report, with a note that the analyst chose it. Dismissed evidence is left out. |
| `continue` | The agent runs the next round (or several, in automatic mode). |
| `write_report` | The main model writes the report now, from what is pinned and what the agent found. |
| `cancel` | As today. |

### The loop

`runResearch` becomes a function that does **one round** from a saved state and returns the new state (`step`). Automatic mode calls `step` until the report, which is today's behaviour. Supervised mode calls it once, saves, sets `waiting`, and returns. The limits (rounds, searches at once, calls per search, the dollar cap and the reserve) apply to the whole session, not to each step. The "Worth following:" lines of a searcher's findings are read by code into `leads`; the main model still decides in automatic mode, and in supervised mode it only *proposes* (marks the ones it would follow), and the person decides.

### The worker

The same worker, but a run can now wait. A `waiting` run holds no lease and costs nothing. A command wakes it: the worker claims it, applies the commands, runs the next round. There is an idle limit (say 7 days) after which a waiting session is closed with the report written from what it has, so nothing waits for ever.

### The screens

The run page keeps its shape (the question, the meter, the report) and gets a working area while the run waits: the **leads** (follow, drop, add your own), the **evidence** (pin, dismiss, open the original), and a **command bar** at the bottom (ask a follow-up, run a search with a tool picker, continue, write the report). The mock screens are in the Claude Design canvas.

### Build order

1. **Slice 1: supervised mode, with the checkpoint.** Save the loop's state after each round (this also fixes the crash restart), the `waiting` status, structured leads, `follow_lead`, `drop_lead`, `continue`, `write_report`, and the leads panel. This is the smallest thing that is already worth using.
2. **Slice 2: the person's own searches and pins.** `search`, `pin`, `dismiss`, and the evidence panel with the tool picker.
3. **Slice 3: follow-up questions, taking over a running run, and the evaluation view** (what was followed and dropped, and how the report differed).

## Open questions

- **Who may supervise?** Probably the person who started the run; the others read.
- **Does a person's search cost count against the run's cap?** Moot since 2026-11-16: runs have no money limit (see log entry 18). A session is bounded by its rounds and by the app's daily budget cap.
- **Leads:** how to tell that two leads are the same (the agent raises "the eval changed" twice). Proposed: the main model merges them when it proposes; the person can drop a duplicate.
- **A human-run `search_discussions` takes 20 to 40 s on the real data** (see log entry 14). A person will not wait that long: the text index should come before slice 2.
- **Prompt injection:** a lead comes from untrusted text. It is shown to the person as a claim and only becomes a search's question after they follow it; the searcher is still told that results are untrusted.

## After the design review (2026-11-16)

Claude Design's handoff changes and adds to the proposal above. What we decided:

- **Direction B**: one column (leads, search, evidence) and a sticky right rail "Round N" with every queued choice, with undo, and the Start / Write buttons. Your own search results are queued and join the evidence at the start of the next round.
- **Three-way choice per lead:** Follow, Let the agent decide (it shows the agent's suggestion), Drop. The default is the suggestion, so a person who changes nothing sees what will happen. The suggestion comes from one short model turn after each round (`proposeLeads` in `analyze/research/loop.ts`).
- **"Must use" and "leave out"** replace pin and dismiss (slice 2). A "must use" post from a discussion is cited only under "What people are saying"; the report prompt says so and a check will make sure every must-use item is cited.
- **"Check it now"** (slice 2, new): a small run of up to 3 searches for one lead while the session waits, results held until the person uses or discards them. It will be a queued job like a lookup, so a waiting session costs nothing until someone asks.
- **Discussions search** (slice 2) gets a **Match** choice: exact words, or similar meaning (vector search). The vector search assumes the raw posts are embedded (a pool in `item_embeddings` with a row per post); that is being done separately, and until it is, only exact words work for discussions. The sources of discussions are to include **Hacker News** (stories are already collected, in `news_articles` with origin `hn`; the comments are not) and **LessWrong** (no collector yet: a new one, following `collect/new-collector-checklist.md`).
- **The report names the person** ("Ana Ruiz chose 3 sources…"), not "you", because reports are shared; `research_runs` now keeps who asked (`created_by`, `created_by_name`). Per-action cost is out of scope for now.

### Slice 1: what is built

Everything for a supervised session that waits and goes on, with the screens of direction B for the waiting state (not the search, evidence marks or lead checks).
- **Database** (migration `0022_research_sessions.sql`): `research_runs` gets `mode`, `round`, `state` (the checkpoint, JSON), `waiting_since`, `created_by`, `created_by_name`, and the status `waiting`; a new table `research_commands` (who did what, when, in order; applied only once the round that used it is saved).
- **The loop** (`analyze/research/loop.ts`): `runResearch` takes `mode` and an optional `resume` (a saved state and the person's choices); after each round it saves the state, and a supervised run raises leads (read by code from the searchers' "Worth following:" lines), asks the main model what it would do about each, and stops. Automatic runs save too, so a worker that dies carries on from its last round instead of starting again.
- **The worker**: claims a waiting session when a `continue` or `write_report` command arrives, applies the choices, closes a session left for 7 days (writes its report), and sends a session whose round could not be answered back to waiting with the reason (the choices are kept), instead of failing it.
- **The API**: `POST /research` takes `mode`; `GET /research/:id` has a `session` (leads, choices, evidence, whether another round is possible, when it closes, whether the reader may steer); `POST /research/:id/commands` (lead choice, continue, write report); only the person who asked, or an administrator, may steer.
- **The page**: the mode choice on the form, the supervised header, the waiting screen with the leads, the rail and the evidence in three groups (the discussions in the amber box), the closing notice, the failed-round banner, and "the session stops after this round" while a round runs.
- **Not in slice 1:** the finished-report changes (the steered line, the timeline), the search, must-use and leave-out, lead checks, "also look into", take over, reopening, and the edge states E5 and E6.


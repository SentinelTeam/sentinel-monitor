# Handoff: Supervised research sessions (Sentinel → Ask → Research)

## Overview
Today a Sentinel research run works alone: an agent plans, searches (our items, the web, unreviewed discussions), and writes a sourced report. A person can only watch and cancel.

This feature adds a **session** with two modes:
- **Automatic** (exists today): round → round → report. New: a **Take over** button switches it to supervised; it stops at the end of the current round.
- **Supervised** (new): the agent stops after every round and **waits**. While it waits, the person can steer the next round, then start it or ask for the report.

## Build which direction
Two layouts were prototyped. They share all behaviour, data and copy; only the waiting screen's layout differs.

- **Direction B, "The order" (build this unless told otherwise).** One column (leads → search → evidence) plus a sticky right rail called "Round N list" that shows every queued choice with undo, and the Start / Write buttons. Results from your own search are *queued* and join the evidence at the start of the next round.
- **Direction A, "Desk".** Leads left (5fr), evidence right (7fr), sticky bottom bar with a one-sentence summary of what the next round will do ("Round 2 will follow 2 leads, …"). Search opens inline above the evidence. Added results join the evidence immediately.

Where the README says "B only" or "A only", it refers to that difference.

## About the design files
The files in `prototypes/` are **design references written in HTML**. They show the intended look and behaviour; they are not production code. Recreate them in Sentinel's existing frontend stack, using its components and patterns. Open any `.dc.html` file in a browser (keep `support.js` next to it). Each prototype has a dark **jump bar** at the top to reach every state: Waiting, Check a lead, Search yourself, Search by meaning, Round running, Waiting round 2, Report, Automatic + take over.

`original_boards/4-states-and-commands.png` is the team's original spec board (states and command table). The section "Changes to the spec" below lists what this design adds to it.

## Fidelity
**High fidelity** for layout, copy, states and behaviour. Colours and type were matched from screenshots of existing Sentinel pages, not from code. **Where Sentinel already has a token or component (nav, buttons, tags, the dashed amber "unreviewed" box), use Sentinel's version.**

## Rules that must not change (decided by the product team)
1. **Rounds, not live chat.** Commands are queued and applied at the start of the next round, never in the middle of one.
2. **Unreviewed always looks different.** Anything from discussions (Reddit, X, 4chan, HN) uses a dashed amber box and an "UNREVIEWED" tag, wherever it appears: evidence, search results, lead-check findings, sources, and leads raised from an unreviewed item ("UNREVIEWED SOURCE").
3. **Unreviewed material is cited only in the report's "What people are saying" section**, even when the person marked it "Must use". It is never stated as fact in Answer or What we have.
4. Page style follows existing Sentinel pages: serif page title, blue accent, little chrome, plain language. Desktop width.

## Screens / states

### 1. Header (all states)
- Title "Research" (serif, 40px/500), key `#14` (mono 14px, grey), link "← all asks".
- Meta line (13px grey): `Last 7 days · 16 Nov 08:00 UTC · asked by Ana Ruiz`.
- The question (serif 22px, max-width 820px).
- Status row: mode pill (SUPERVISED blue / AUTOMATIC grey / DONE green / FAILED red; 11px/600, letter-spacing .1em), status text ("Round 1 done · waiting for you"), and amount spent in small mono grey (`$0.052 of $0.25`). **Cost is deliberately quiet; per-action cost is out of scope for now.**

### 2. Waiting after a round (supervised), the main screen
- **Brief** (16px, one paragraph) that says what happened and what to do, e.g. "Round 1 kept 15 items and raised 4 leads it could not check. Decide on the leads, or check one now and see what it finds. Mark what the report must use. If you start round 2 without choosing, the agent follows its own suggestions."
- **Leads** ("what the agent saw but could not check"). Each lead has:
  - Text, source key + label ("from [d2] Reddit comment, r/singularity"), and the UNREVIEWED SOURCE tag when the source is a discussion.
  - **A three-way choice: Follow · Let the agent decide (shows the agent's own suggestion: "follow" or "skip") · Drop.** The default is the agent's suggestion, so the person always sees what happens if they change nothing. A shows this as a segmented control; B as radio buttons.
  - Outcome line (A): "Round 2 will look into this" / "Round 2 will skip this" / "Dropped. The agent will not raise it again." Dropped leads are struck through.
  - **Check it now** button (see 4).
  - In round 2 and later, the previous round's leads are listed under "FROM ROUND 1", each with what came of it.
- **Ask the agent to look into something**: one free-text field for a follow-up question *or* a new lead (these were two separate boxes before; they're merged). Added items are queued for the next round, with "remove".
- **Evidence · N shown to the model**:
  - Filter chips: `All N` · `Must use N` · `New N` (new since the last round, or from your own search or lead check).
  - Grouped into **Our items**, **The web** (white boxes) and **Discussions · unreviewed** (dashed amber box, with the line "Nobody checked these. The report cites them only under 'What people are saying'.").
  - Each row: key in mono, title, meta, a **"Must use" checkbox** (this was "Pin"), and a **"leave out" text link** (this was "Dismiss"; it becomes "restore"). The two are mutually exclusive. They are styled differently from the lead controls on purpose: lead controls steer the next round, while these decide what the report rests on.
  - Marking an unreviewed item "Must use" shows the note: "The report must use this, but only in 'What people are saying'. It will not be stated as fact."
- **Next-round controls**
  - A: bottom bar with "ROUND 2 WILL" + a generated sentence, "Write the report now" (outline), and **"Start round 2" (the only filled blue button on the page)**.
  - B: right rail "Round 2". It lists every choice (lead choices marked "you" or "the agent's suggestion"; must-use and leave-out items; queued search results; used lead checks; running checks) with undo, then "Also look into" input, **Start round 2** (filled blue), Write the report now, and "switch to automatic".

### 3. Run a search yourself (slice 2)
- Tools: **Our items**, **The web**, **Discussions** (tagged UNREVIEWED). "Open a thread" is not a search: it is a "Read thread" link on each result, plus pasting a link (B: a fourth option in the tool select, whose placeholder becomes "Paste a link to a thread").
- Words field ("Names and distinctive words work best").
- **Match: Exact words · Similar meaning** (vector search), for Our items and Discussions only. Hint copy:
  - Exact: "Finds items that contain all of these words."
  - Similar meaning: "Finds items about the same thing in other words, closest first." Results are ranked by similarity and tagged "ALL WORDS" or "CLOSE MATCH". **Don't show raw similarity scores.**
  - The web: no Match control ("The web uses the search engine's own matching.")
- Discussions only: Days back (7/14/30) and Where (Reddit, X and 4chan / one of them).
- **Results never enter the evidence on their own.** The header says "N POSTS · NOT IN THE EVIDENCE YET". Each result has "Add to evidence" (A) or "Queue for round N" (B), plus "Read thread". Discussion results are shown in the amber box. "Add all" adds every result shown.
- Added results show the tag "NEW · YOUR SEARCH" (A) or "YOUR SEARCH · JOINS IN ROUND N" (B) in the evidence list.
- Empty result (see edge state E5): offer the same words on the other tools.

### 4. Check a lead now (slice 2, new)
The person can send a small agent run to one lead while the session waits, see what it finds, and decide.
- **Check it now** → the card shows "CHECKING THIS LEAD · UP TO 3 SEARCHES", the current step (Planning → Searching our items → the web → discussions → Reading), and "Keep working. Nothing joins the evidence until you say so." Several checks can run at once. The rest of the page stays usable.
- When it finishes: **"WHAT THE CHECK FOUND · NOT IN THE EVIDENCE YET"**, a 1–2 sentence summary, and the items found (unreviewed ones in amber). Two buttons:
  - **Use in round 2 · N items**: the items join the evidence (tagged "NEW · LEAD CHECK", or "LEAD CHECK · JOINS IN ROUND N" in B), the lead counts as checked (its Follow/Drop control is hidden), and the next round won't look into it again. Undo is available.
  - **Discard**: the findings are dropped (kept in the audit trail only) and the lead goes back to Follow / Agent / Drop. Undo is available.
- A check that finds nothing still produces a summary ("No item or web page links …"). "Use" then passes the negative finding to the next round.

### 5. Round running
- Left: "ROUND 2 · WHAT THE AGENT IS DOING", a step list with ✓ done / ● running (blue) / ○ pending, each step with a detail line ("'METR appendix B task suite' · 1 kept").
- Right: what this round is working from (the applied choices). Footer/rail: "The session stops after this round and waits for you.", plus **Cancel the run**.
- Choices made during a round apply to the round after it.

### 6. Automatic run + Take over (slice 3)
- Same step list. Rail/footer: "Nobody is steering. The agent goes from round to round and writes the report on its own."
- **Take over** (filled blue) becomes "Undo take over", with the note "Stops after round 2 and waits for you." When the round ends, the session enters Waiting in supervised mode.
- Too late (the report is being written): disabled, with the reason shown (E6).

### 7. The finished report
- **Steered line** (replaces the "Steered by you" counts strip): "Ana Ruiz chose 3 sources the report had to use. One is unreviewed and appears only under 'What people are saying'." Use the person's **name**, not "you", because reports are shared with other analysts. Add a "See every step" link (A).
- Report sections: ANSWER, WHAT WE HAVE, **WHAT PEOPLE ARE SAYING · UNREVIEWED** (amber dashed box, ending with "This is what people wrote. Nobody checked it."), GAPS AND DISAGREEMENTS. Citations are mono superscripts `[n]`.
- **Sources**: list *every* cited source, each with kind and meta. Tags: UNREVIEWED, MUST USE · ANA, FROM ANA'S SEARCH. One number per source (the old board cited one Reddit comment under two numbers).
- **How this was made**: a timeline of agent rounds and the person's steps (who + what). Person entries are shown in blue.
- Reopen: "Ask a follow-up question" + **Reopen** (slice 3).

## Edge states (see `Research Session Edge States.dc.html`)
- **E0**: change to board 4 (see below).
- **E1, no leads raised**: "Write the report now" becomes the primary button. Start round 3 works only after a question is added.
- **E2, last round allowed**: Follow/Drop and search are hidden. Open leads are listed under gaps in the report. The only action is "Write the report".
- **E3, a round fails**: shows the failed step. Choices and earlier rounds are kept. Actions: "Run round 2 again" (primary) and "Write the report from what we have".
- **E4, waiting a long time**: a banner from day 6: "This session closes tomorrow, 17 Nov. If nothing happens, Sentinel writes the report from what it has and uses what you marked." The asks list shows "waiting for you · closes in 1 day".
- **E5, your search finds nothing**: offer the same words on the other tools.
- **E6, take over too late**: the button is disabled, with the reason shown next to it.

## Changes to the spec (board 4)
States: inside **waiting** there are now three sub-states: *idle* (no lease, no cost), *checking a lead* (small run, results held), and *your own search* (one tool call, results held). Nothing reaches the main model until the next round starts.

New or changed commands:

| Command | What happens | Slice |
|---|---|---|
| `follow_lead · drop_lead` | Unchanged. The UI also records "left to the agent" (no command). | 1 |
| `continue` / `write_report` | Unchanged. Labels: "Start round N" / "Write the report now". | 1 |
| `search(tool, words, match)` | New `match` = `words` \| `meaning`. Results are held until the person adds/queues them; only those join the evidence (get keys). | 2 |
| `pin · dismiss` | UI labels "Must use" / "leave out". Pinned unreviewed items are cited only in "What people are saying". | 2 |
| `check_lead(lead)` | New. A small run (≤3 searches) for one lead while waiting. Findings are held. | 2 |
| `use_check · discard_check` | New. Use: the found items join the evidence and the lead is marked checked. Discard: audit trail only. | 2 |
| `ask(question)` | Same field also accepts a new lead. | 3 |
| `take over` | Unchanged. | 3 |

Every command is recorded with who/what/when (audit trail + evaluation data), including "left to the agent" choices, discarded checks, and which search results were added.

## State (per session, client view)
```
mode: 'supervised' | 'automatic'
status: 'queued' | 'working' | 'waiting' | 'done' | 'cancelled' | 'failed'
round: number
leads[]: { id, round, text, short, sourceKey, sourceLabel, unreviewed, agentSuggestion: 'follow'|'skip', result? }
leadChoice: { [leadId]: 'follow' | 'agent' | 'drop' }          // default 'agent'
leadChecks: { [leadId]: { phase: 'running'|'done'|'used'|'discarded', step, summary, found[] } }
evidence[]: { key, group: 'items'|'web'|'disc', round, title, meta, origin: 'agent'|'search'|'check' }
mustUse: Set<key>   leftOut: Set<key>   // mutually exclusive
questions[]: string
search: { tool, words, match, daysBack, where, results[], added: Set<key> }
filter: 'all' | 'must' | 'new'
takeOver: boolean
```
Shown-to-model count = evidence minus leftOut. "New" = items from the last round, your search, or a lead check.

## Design tokens (matched from screenshots; prefer Sentinel's own)
- Page background `#f8f7f3`; surfaces `#ffffff`; subtle panels `#f3f1ec`, `#fbfaf7`
- Ink `#1c1d20`; secondary text `#3b3d42`, `#5d616b`; muted `#6b6f78`, `#8a8d94`
- Lines `#e2e0d9` (cards), `#eeece6` (rows), `#c9c6bd` (inputs and outline buttons)
- Accent blue `#1f5ba8` (primary button, checkboxes, links); dark blue text `#1f4f8f`; blue tint `#e6eef8` / `#e8eff8`
- Unreviewed: background `#f6efe2`, border `1px dashed #b8742a`, tag/text `#9a4f12`, note text `#7a5530`, row divider `#eadfca`
- Success `#2d6a3b` / tint `#e3efe4`; failure `#8f2d22` / tint `#f6e3e0`
- Type: IBM Plex Serif (page title 40/500, question 22, rail titles 20), IBM Plex Sans (body 14–16, labels 12/600 uppercase with letter-spacing .1em, tags 10–11/600 with .08em), IBM Plex Mono (keys, amounts, commands)
- Radius 3px (cards, buttons), 2px (tags), 14px (filter chips). No shadows.
- Buttons: primary = filled `#1f5ba8`, **only one per screen**; secondary = white with a `#1c1d20` border; tertiary = white with a `#c9c6bd` border; actions inside the search panel = filled `#1c1d20`.

## Slices (markers S1–S3 in the prototypes)
- **S1**: supervised waiting, lead Follow / Agent / Drop, Start round / Write report, round running, edge states E1–E4.
- **S2**: your own search (tools, Match), Must use / leave out, evidence groups and filters, lead check, E5.
- **S3**: Ask the agent to look into something, Take over, Reopen with a follow-up, E6.

## Files
- `prototypes/Research Session B.dc.html`: direction B (recommended)
- `prototypes/Research Session A.dc.html`: direction A
- `prototypes/Research Session Edge States.dc.html`: E0–E6
- `prototypes/support.js`: runtime needed to open the prototypes; not part of the build
- `original_boards/4-states-and-commands.png`: the original spec board

The prototype data (METR example, keys like `n12`, `w1`, `d2`) is sample content. Wire it to the real session API.

# Pipeline overview

![Collectors write rows to the database; the analysis reads items from it and writes each item's state back](../img/pipeline-overview.png)

## Design

There are two main layers that only talk to each other through the database:

- **Collection** (`collect/`) saves what Reddit, Twitter, 4chan, news sites and a few forums say, one table per source. Collectors make no model calls and drop nothing for being irrelevant, so a better prompt can be re-run over old data later.
- **Analysis** (`analyze/`) reads items from those tables, and writes what it decided about each item back to the database.

## Item lifecycle

| Step | What it does | Model |
|---|---|---|
| **Enqueue** | Adds every new item to `analyzable_items` and applies the rules that set some items aside (published more than 7 days ago, a retweet of a tweet already queued, and so on). News waits until the text service has fetched the page | none |
| **Custos** (comments only) | A small classifier of our own, hosted on Modal, that skips comments unlikely to pass stage 1. See [comment-prefilter.md](comment-prefilter.md) | our own, small |
| **Stage 1** | Reads the title and the start of the text. Says whether the item is relevant, scores it 1 to 10 and names the desks it belongs to | cheap |
| **Stage 2** | Reads the full text of what passed. Writes a summary and an importance of 1 to 10 | stronger |
| **Daily report** | Groups the kept items by desk and checks the links. Runs after 06:00 UTC | stronger |
| **Weekly report** | Made from the daily ones | stronger |

The state of every item lives in one table, `analyzable_items`: `pending_1`, `rejected_1`, `pending_2`, `rejected_2`, `ready`, `reported`, plus `skipped` and `failed`. Each stage looks for items in one state and writes the next, so the stages need no other way to talk to each other. Every model call is recorded with its stage and cost. The daily spending cap is the sum of those costs.

## Read next

| To know | Read |
|---|---|
| How the item-by-item analysis works: states, leases, stages | [analysis-pipeline.md](analysis-pipeline.md) |
| How comments are filtered before stage 1 | [comment-prefilter.md](comment-prefilter.md) |
| How the database is organized | [../../store/README.md](../../store/README.md) |
| How a collector works, and how to add one | [../../collect/README.md](../../collect/README.md) |
| How to run the analysis and make a report by hand | [../../analyze/README.md](../../analyze/README.md) |

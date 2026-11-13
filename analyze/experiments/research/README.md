# Gold questions for deep research

`gold.json` is the list of questions `analyze/experiments/research-gold.ts` runs, one after another, with the real models (it costs money: it will not start without `--budget`, and `--dry` lists what would run).

Each entry: `id`, `question`, `days` (how far back the items may be), `capUsd`, and optionally `expectIds` and `notes`.

- **`expectIds`** are `analyzable_items` ids that an analyst says a good answer must find (the digits in a key: `n20643726` is 20643726). The runner then reports how many of them the run found and how many the report cites. It cannot be made up by a model: it is what an analyst knows about the store.
- **Good questions** are about something that really happened recently, that our collected items cover in part, and that does not fit the daily report's categories well. Add a few a week, from what analysts actually ask (the lookups already made are in the `lookups` table).
- What is scored without a person: the share of the report's sentences that carry a citation, citations the model invented (always 0 is the goal), items and pages shown and cited, cost and time. **Whether the report is right still needs a person**: run with `--out results.json` and read the reports.

Starter: one question, from the first real run. More need an analyst.

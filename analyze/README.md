# Analysis

Everything collected since the last run → labels → stories → summaries.

Long-running: a run every 15 minutes, and the next one right away while items are waiting. A run in progress finishes before the container stops.

## Run

```
pnpm analyze [-- --since 60] [-- --max-items 2000] [-- --max-cost 5]
```

| Option | Meaning | Default |
|---|---|---|
| `--since N` | minutes to look back when there is no previous run | 60 |
| `--max-items N` | items per run; the rest waits for the next run | 2000 |
| `--max-cost N` | USD; stops sending LLM calls once the run has spent this much | 5 |

## Daily budget

`ANALYSIS_DAILY_CAP_USD` (default 20). Each run is capped at what is left of today's budget (UTC); when it is spent, runs are skipped until midnight UTC.

# docs

## Diagrams

Hand-drawn diagrams of the design, each as an **image** (shows on GitHub and in Slack) and as an **HTML page** (the original; GitHub shows `.html` as source code, so download it and open it in a browser, with an internet connection for the drawing library and fonts).

| Diagram | What it shows |
|---|---|
| [image](img/pipeline-overview.png) · [pipeline-overview.html](designs/pipeline-overview.html) | The overview (drawn 2026-11-15): collectors write to the database, the analysis reads items from it and writes each item's state back. Shows the collectors, the database, enqueue, the Custos comment classifier, stage 1, stage 2, the daily and weekly reports. Start here before the detailed diagrams below |
| [image](img/analysis-pipeline.png) · [analysis-pipeline.html](designs/analysis-pipeline.html) | The item-by-item pipeline (built, live): one state table, stage 1, stage 2, a daily report; the states of an item; two workers and a crash; the report. Drawn on 2026-10-08, so it does not show the weekly report: the [.md](designs/analysis-pipeline.md) is the current version |
| [image](img/analysis-stories.png) · [analysis-stories.html](designs/analysis-stories.html) | The stories design (built): how collected items become stories: rules, LLM triage on every item, LLM grouping into stories per desk, summaries; estimated daily volumes |
| [image](img/store-sketch.png) · [store-sketch.html](designs/store-sketch.html) | How the data is organized: one table per source, the cross-source view, the story layer (stories, scopes, entities, events, claims); an example of one story on two desks |
| [image](img/store-example.png) · [store-example.html](designs/store-example.html) | A worked example, row by row: two stories followed through every table, from raw posts to the daily digest |
| [image](img/reddit-collector.png) · [reddit-collector.html](designs/reddit-collector.html) | Reddit collection: the subreddit queue, interchangeable workers, the shared pool of API keys, adaptive polling, failure handling |
| [image](img/twitter-collector.png) · [twitter-collector.html](designs/twitter-collector.html) | Twitter collection: the account queue, request volume compared with the old worker, how tweets are stored |

## Documents

| Document | What it is |
|---|---|
| [status.md](status.md) | **Start here:** what runs where, the state of each part, open items by priority |
| [next-work.md](next-work.md) | The manager's asks of 2026-10-12 (reading shortcuts, markdown export, a CLI, source and date checks, Chinese sources and 4chan, the subdomain and the shutdown of the old infrastructure), with what exists and what is open for each; most of the reading asks are marked done |
| [manager-notes-2026-10-19.md](manager-notes-2026-10-19.md) | The manager's asks of the week of 2026-10-19, as pasted and then one by one |
| [deploy/README.md](../deploy/README.md) | How to set up and run the server |
| [deep-research.md](designs/deep-research.md) · [log](designs/deep-research-log.md) · [reading guide](designs/deep-research-reading-guide.md) | Deep research (Ask → Research), built, not deployed: the goal, the decisions (store plus web, a live trace, a dollar cap per run, no agent framework), the loop, the tools, the first real run's cost; the log is a running notebook of what was decided, measured and got wrong |
| [research-session.md](designs/research-session.md) | Research session (proposal, nothing built): a person steering a run, following or dropping leads, running a search, pinning results; why a session on shared state and no framework |
| [analysis-pipeline.md](designs/analysis-pipeline.md) | Item-by-item analysis (built, live): stage 1, stage 2, the daily report, and the weekly report made from the daily ones |
| [../analyze/README.md](../analyze/README.md) | Analysis: how to run it, the settings, the commands for reports by hand (`analyze:report`, `analyze:weekly`, `analyze:cite`, `analyze:status`) |
| [analysis-stories.md](designs/analysis-stories.md) | Analysis with stories (built, no longer run; expected end state): decisions, stages, cost estimates |
| [../store/README.md](../store/README.md) | The database: tables, migrations, how to set up a new one |
| [reddit-collector.md](designs/reddit-collector.md) | Reddit collector design and decisions |
| [../collect/twitter/README.md](../collect/twitter/README.md) | Twitter collector: how it works and how to run it |
| [../collect/README.md](../collect/README.md) | The collect layer: what a collector is, and the layout of `collect/` |
| [../collect/new-collector-checklist.md](../collect/new-collector-checklist.md) | Checklist for adding a collector |
| [sources.md](designs/sources.md) | Every source usul and eye-of-sauron pull or planned to pull, and whether we have it (update the Status column as sources are added) |
| [comment-prefilter.md](designs/comment-prefilter.md) | A filter in front of stage 1, for Reddit comments (2026-10-29): the post's verdict says most of it (74% of comments sit under rejected posts), the length baseline, the Custos model, what was decided and the plan |
| [news-parity.md](designs/news-parity.md) | News collection compared with usul and eye-of-sauron, source by source (as of 2026-10-06) |
| [analysis-chan.md](designs/analysis-chan.md) | Analysis of 4chan posts (built 2026-10-16, off by default: `ANALYSIS_CHAN=on`; the prompts were never run against the real model) |
| [chan-new.md](designs/chan-new.md) | "Possibly new" on 4chan with no model judging (built 2026-10-27, off) |
| [new-kind.md](designs/new-kind.md) | "Possibly new": flagging kept items that nothing earlier resembles, by embeddings (built, with the decisions D1 to D10) |
| [unwatched-subreddits.md](designs/unwatched-subreddits.md) | Feeding the posts of subreddits nobody polls into "Possibly new" (built 2026-10-27, off, threshold not chosen) |
| [map-places.md](designs/map-places.md) | Places on the map: how places are extracted from items, and the decisions D1 to D7 |
| [early-signals.md](designs/early-signals.md) | What people in a country talk about that the report does not have yet: the first test run, the Countries page and the daily job (2026-10-30) |
| [event-groups.md](designs/event-groups.md) | Attaching items to stories by embeddings: design only, on hold |
| [self-hosted-models.md](designs/self-hosted-models.md) | Self-hosted or lean models for the analysis: what is open (2026-10-26, nothing decided) |
| [open-source-sol-replacement.md](designs/open-source-sol-replacement.md) | An open-weight model in place of sol: the research, and the routing built to try it (2026-10-27) |
| [deploy-runbook.md](deploy-runbook.md) | What is waiting to be deployed, in order, each step with its check and its undo (written 2026-10-27) |
| [postmortem-2026-10-openrouter-credit.md](postmortem-2026-10-openrouter-credit.md) | Postmortem: the analysis stopped when the OpenRouter credit ran out |

To regenerate the images after changing a diagram (needs Google Chrome and ImageMagick):

```bash
for f in analysis-pipeline analysis-stories store-sketch store-example reddit-collector twitter-collector; do
  google-chrome --headless=new --hide-scrollbars --window-size=1400,9000 --virtual-time-budget=8000 \
    --screenshot="docs/img/$f.png" "file://$PWD/docs/designs/$f.html"
  convert "docs/img/$f.png" -fuzz 2% -trim +repage -bordercolor '#f7f8fa' -border 28 "docs/img/$f.png"
done
```

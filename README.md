# <img src="frontend/app/icon.png" alt="" width="36" align="absmiddle"> Sentinel Monitor

This is a program that surveys many sources on the internet (Reddit, Twitter, 4chan, general news, gdelt, white house announcements, hacker news, etc.), and turns them into daily and weekly reports of global catastrophes. Sentinel's forecasters use those reports to write their [newsletter](https://blog.sentinel-team.org/).

It replaces previous iterations of this software, initially [eye of sauron](https://github.com/NunoSempere/eye-of-sauron) and then [usul](https://github.com/NunoSempere/usul), with a better architecture and more general pipelines.

## Getting started

Go to [monitor.sentinel-team.org](https://monitor.sentinel-team.org) and see the daily and weekly reports.

![](docs/img/monitor.png)

### Running this repo

```
git clone https://github.com/SentinelTeam/sentinel-monitor.git
cd sentinel-monitor
pnpm install
cp .env.example .env # and fill-in the environment variables.
```

```
pnpm test:db            # a throwaway Postgres for the integration tests
pnpm test               # unit tests (pnpm test:integration, pnpm test:all)
pnpm typecheck && pnpm lint
pnpm collect:*
pnpm analyze
pnpm api:dev
pnpm frontend:dev
```

Collectors, the pipeline and the API are `pnpm collect:*`, `pnpm analyze` and `pnpm api:dev`; the reading pages are `pnpm frontend:dev`. They need a `.env` (see `.env.example`). On the server everything runs from `deploy/docker-compose.yml`; see [deploy/README.md](deploy/README.md).

## Architecture.

![](docs/img/pipeline-overview.png)

Principles.

1. **Collectors only collect.** They save everything they fetch, make no LLM calls and drop nothing for being irrelevant, so a better prompt can be re-run over old data. See the [collector guide](collect/README.md#adding-a-collector).
2. **The database is the contract.** Layers never call each other; they read from and write to Postgres.
3. **The item is the unit of analysis.** Each item has one row in `analyzable_items` with its state, the output of each stage and the lease of the worker that holds it. A stage writes a state and the next stage's workers look for it, so a crash loses nothing. See [analysis-pipeline.md](docs/designs/analysis-pipeline.md).
4. **Every LLM call is recorded** with its stage and cost. The daily cap is the sum of those rows.
5. **New code is TypeScript.** 

The above is in contrast with previous repos, which had their own analysis pipelines for each source, which made adding new sources more difficult and increased the complexity of the repo with each source.

### Sources

| Source | Coverage | Collector |
|---|---|---|
| Reddit | Posts and comments of a watched list of subreddits | [collect/reddit/](collect/reddit/) |
| Twitter/X | Tweets of a watched list of accounts | [collect/twitter/](collect/twitter/) |
| 4chan | Every post of the boards g, biz, his, k, int, news and sci | [collect/chan/](collect/chan/) |
| LessWrong and the EA Forum | Posts and comments; the Alignment Forum comes with LessWrong | [collect/forums/](collect/forums/) |
| RSS feeds | Government (White House, DSCA, CISA), UN News, AI labs, the technology press, outlets from India, Russia and China, and Google Alerts | [collect/news/rss/](collect/news/rss/) |
| GDELT | Articles that report mass casualties | [collect/news/gdelt/](collect/news/gdelt/) |
| Hacker News | Popular stories | [collect/news/hackernews/](collect/news/hackernews/) |
| arXiv | New papers on AI and machine learning | [collect/news/arxiv/](collect/news/arxiv/) |
| Wikipedia | The current events pages | [collect/news/wikinews/](collect/news/wikinews/) |
| Guangming Daily | Chinese military news | [collect/news/gmw/](collect/news/gmw/) |
| Anthropic | News, research and engineering posts | [collect/news/anthropic/](collect/news/anthropic/) |
| AI alignment | Misalignment reports, alignment posts and system cards of OpenAI and Anthropic; posts of UK AISI, Apollo Research, Transluce and Irregular | [collect/news/alignment/](collect/news/alignment/) |
| NOAA space weather | Alerts | [collect/news/swpc/](collect/news/swpc/) |

Missing a source? Adding one is a single folder: see the [collector guide](collect/README.md#adding-a-collector).

### Custos (classifier):

Reddit comments are most of what stage 1 reads, and it rejects almost all of them: about 2 in 1,000 pass. Paying a language model to reject each one is the largest avoidable cost of the pipeline, so two filters can run before it.

1. **A rule with no model, on by default.** Most comments sit under a post that stage 1 already rejected. A short comment under a rejected post is skipped.
2. **Custos.** A ModernBERT-large fine-tuned on our own stage 1 verdicts. It scores each comment with the chance that stage 1 would pass it, and comments under a cut are skipped. On 712,553 comments scored without dropping any, the cut removed 67% of them and kept 99.7% of those stage 1 passed. None of the 1,604 comments that stage 2 had kept scored under the cut.

We send a sample of the skipped comments to be judged anyway, so we can have a better idea of where to improve.

Custos runs as an HTTP endpoint that you host (ours is a GPU rented by the second). Without one the pipeline works the same, at a higher cost. The measurements are in [comment-prefilter.md](docs/designs/comment-prefilter.md) and the settings in [analyze/README.md](analyze/README.md#the-filter-in-front-of-stage-1).

For an older version of Custos you can read [this post](https://jorgecambra.com/blog/custos-part-1). The model itself is not public yet: if you are interested in it, write to jcambra@sentinel-team.org.

## Interesting functionality

### Daily and weekly reports

Every day the items that passed both stages become one [daily report](https://monitor.sentinel-team.org/digest). It opens with a short summary of the day and the points not to miss, and then goes section by section, by topic or by country. Each point comes with links to the sources behind it, so anything in the report can be checked. When an item (tweet, post, etc) only says "Reuters reported…" and links to nothing, the monitor looks for the article itself and links to that.

Every Friday the seven daily reports become a [weekly report](https://monitor.sentinel-team.org/digest/week). Points about the same development are grouped into storylines, so something that ran all week reads as one story and not as seven separate entries. The top storylines are very detailed, and contain plenty of sources.

Due to the high importance we give to AI developments, both reports give it extra room. The daily report has an AI section that gathers every point about AI, including those filed under a country. There is a separate [AI weekly](https://monitor.sentinel-team.org/digest/ai/week), organized by capability, safety, governance, misuse and labor.

Both reports can be read by source. A row at the top lists every source behind the report; choose one and the page shows only its items.

<img src="docs/img/digest-sources.png" alt="The row of sources at the top of a report, each with its number of items" width="830">

There are also plenty of keyboard shortcuts to make your life easier: move between points and sections, open a source, mark points, and copy or download them as Markdown (these three once signed in: each use is recorded; otherwise the page offers "sign in to export"). Press `?` on the page for the list.

<img src="docs/img/digest-shortcuts.png" alt="The list of keyboard shortcuts" width="340">

How the reports are built is in [analysis-pipeline.md](docs/designs/analysis-pipeline.md#the-report), and the commands are in [analyze/README.md](analyze/README.md#the-report).

### TUI

In practice, the website is slow for navigating items, so an experienced operator can review items faster with a TUI (a terminal interface). This provides a similar interface but allows for faster movement between items, and for greater interaction with the filesystem, although it is less accessible to the public. Shortcuts can be seen with `?`; e.g., `O` opens a source, `I` creates an image to be shared on twitter, etc.

![](docs/img/tui.png)

![](docs/img/china.png)

![](docs/img/disables.jpeg)

### Map

Sometimes we want to go in a more visual manner. The [map](https://monitor.sentinel-team.org/map) is for that: one glance shows which parts of the world produce more items worth our attention right now.

![The map of the last 7 days: each country in the color of its level, with the legend](docs/img/map.png)

Each country is colored by how severe its recent items are, over the last 1, 3, 7 or 30 days. The color is decided by how severe its items are and how many independent sources report them:

| Level | What it means |
|---|---|
| Critical | Five or more independent sources rated an item 9 or 10 in the last three days |
| High | An item rated 9 or 10, said by fewer sources or earlier |
| Medium | The highest item is rated 7 or 8 |
| Low | The highest item is rated 6, the least the pipeline keeps |

Each level in the legend is a filter, so one click leaves only the Critical countries on the map. Click a country to read its most important items and the places they name: cities, regions, straits, facilities.

<img src="docs/img/map-country.png" alt="The panel of a country, here Mexico: the places its items name, then the items" width="340">

Rules for the levels: [api/map/level.ts](api/map/level.ts).

How places are found: [map-places.md](docs/designs/map-places.md).

### Research

The daily and weekly reports are built on fixed sections. Whatever falls outside them might get poor coverage.

[Research](https://monitor.sentinel-team.org/research) starts from a question instead, such as "how did this story evolve, who pushed it, and what is rare about it?"

A stronger model writes a short plan and hands sub-questions to up to three searchers at a time. They are free to look through the items we kept, unreviewed discussions, and the open web, and write back what they found. The main model reads the findings, may follow a lead, and writes a report where every claim cites an item or a web page.

![The research loop: a question, a main model that plans and writes the report, up to three searchers, and their tools](docs/img/research-loop.png)

For example, asked what is known about the cyberattacks on the refrigeration systems of French supermarkets that France has attributed to Iran (what was affected, who made the attribution and on what evidence, whether other European countries were hit, and who disputes it), a run wrote this:

![A research report on the attacks: the answer, what happened by date, what it means and who says what, each claim with its sources, and the run's conversation beside it](docs/img/research-example.png)

The page shows the plan and each search as it runs. You can also steer a run yourself: it waits for you after every round, and you can follow or drop a lead, run a search yourself, or star the sources the report should rest on. When it is done, you can ask follow-up questions.

The same page has three smaller tools:

- **Quick lookup.** Describe something that just happened and read what our kept items say about it, with citations.
- **Tweet lists.** Put a question to every tweet of a list of accounts.
- **Browse.** Search everything we store, whether the analysis kept it or not.

The loop is plain TypeScript with no agent framework. Start at [analyze/research/README.md](analyze/research/README.md). Why it is built this way is in [deep-research.md](docs/designs/deep-research.md). The web search needs a Brave Search key.

### Forecasting questions

After each weekly report, the top storylines can become [forecasting questions](https://monitor.sentinel-team.org/digest/questions): yes/no questions about where a storyline is going, each with a deadline and a rule that says what counts as yes and what counts as no. An analyst can rate each question.

![How the forecasting questions are made: the top five storylines of a weekly report go through agents that draft, refine and verify each question and check it for duplicates, with their tools; every question is stored, the page shows the kept ones and analysts rate them](docs/img/forecast-questions.png)

The method follows [Bosse et al. (2026)](https://arxiv.org/abs/2601.22444). How it runs is in [analyze/README.md](analyze/README.md#forecasting-questions).

Each question is then forecast on the day it is written, four times: by the model alone, with the monitor's own data, with the web, and with both. The forecaster is Metaculus's open-source template bot in every case, so the only thing that changes is what it reads. The page shows the four forecasts of a question on one scale.

![A kept question is forecast in four versions that differ only in what is read first: nothing, the monitor's report, a web report, or both; the same template bot runs five times and the median is the forecast](docs/img/forecast-versions.png)

How the forecasts are made is in [analyze/README.md](analyze/README.md#forecasts-of-the-questions).

After its deadline a question is resolved by models: three readers find out what happened, each on its own, and a stronger model decides when they do not agree. This part is experimental: how often it is right has not been measured, and the versions are not scored against the outcomes yet.

![After its deadline a kept question is settled by three readers that each work on their own; when all three give the same outcome that is the outcome, and when they do not a stronger model from another lab decides; the outcome is stored with every reading and the page shows it as experimental](docs/img/forecast-resolutions.png)

How the resolving runs is in [analyze/README.md](analyze/README.md#resolving-the-questions).

### Signals

Signals tries to look at what we may be missing. Currently two pages do that:

**[Possibly new](https://monitor.sentinel-team.org/possibly-new)** lists the kept items that nothing earlier resembles. Each kept item is turned into an embedding and compared with all the earlier ones; when even the closest is far away, the item goes on the page, with that closest earlier item beside it so you can judge for yourself. The idea is old and has a name, [first story detection](https://preview.aclanthology.org/fix_video/N10-1021.pdf). No model judges anything, so it costs almost nothing. Unusual wording also looks new, so a routine security advisory with product names never seen before will rank high.

**Countries** listens to what people in a country are saying. Once a day, for each country with enough Reddit activity, a model reads a sample of the day's comments next to what the report already has, and writes a few leads: things people there report that the report does not cover. It tries to show what a country talks about.

Two more feeds can go through the same "possibly new" test with no model reading them first: the opening posts of 4chan threads ([chan-new.md](docs/designs/chan-new.md)) and the posts of subreddits we do not follow ([unwatched-subreddits.md](docs/designs/unwatched-subreddits.md)).

The designs are [new-kind.md](docs/designs/new-kind.md) and [early-signals.md](docs/designs/early-signals.md), and the switches are in [analyze/README.md](analyze/README.md#everything-that-runs).

## Roadmap

- **Custos beyond Reddit comments.** Other sources, semi-automated retraining.
- **Places as dots on the map.** Coordinates for the places that items name, and finer outlines.
- **Grouping items into events and stories, at a base level.** So that several sources on one event count as one story, in the reports and on the map.
- **Possibly new beyond English**, and its best items in the reports.
- **Finding new subreddits and accounts** automatically.
- **More sources.**
- **Thresholds from measured samples.** Most of them are first guesses.
- **A cheaper stage 2.** Batch pricing and prompt caching, maybe cheaper models.

Iterate on:

- **Research.** Steering a run is new, and there is still much more we can get out of our own items.
- **Signals.** New. We are still finding out which signals are useful.
- **Map.** The levels and the places both need to be compared with what an analyst would say.
- **Custos.** From scoring comments beside stage 1 to filtering in front of it every day.

## Where to read next

| To… | Read |
|---|---|
| Know what is live and what is open | [docs/status.md](docs/status.md) |
| Find a design or a diagram | [docs/README.md](docs/README.md) |
| Add a source | [collect/README.md](collect/README.md) and [collect/new-collector-checklist.md](collect/new-collector-checklist.md) |
| Change the database | [store/README.md](store/README.md) |
| Run or tune the analysis, make a report by hand | [analyze/README.md](analyze/README.md) |
| Set up or deploy the server | [deploy/README.md](deploy/README.md) |


## License

MIT

## Collaboration

By default this is Sentinel's own repo and customized towards its use case. However, if you would like to use this for something or need help hosting your own version we would like to hear about it: jcambra@sentinel-team.org. 


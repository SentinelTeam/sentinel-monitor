# monitor.sentinel-team.org

This is a program that surveys many sources on the internet (Reddit, Twitter, 4chan, general news, gdelt, white house announcements, hacker news, , etc.), and turns them into daily and weekly reports of global catastrophes. 

It replaces previous iterations of this software, initially [eye of sauron](https://github.com/NunoSempere/eye-of-sauron) and then [usul](https://github.com/NunoSempere/usul), with a better architecture and more general pipelines.

## Getting started

Go to [monitor.sentinel-team.org](https://monitor.sentinel-team.org) and see the daily and weekly reports.

![](docs/img/monitor.png)

### Running this repo

```
git clone git@github.com:SentinelTeam/sentinel-monitor.git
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

Collectors, the pipeline and the API are `pnpm collect:*`, `pnpm analyze` and `pnpm api:dev`; the reading pages are `pnpm frontend:dev`. They need a `.env` (see `.env.example`). *. On the server everything runs from `deploy/docker-compose.yml`; see [deploy/README.md](deploy/README.md).

## Architecture.

![](docs/img/pipeline-overview.png)

Principles.

1. **Collectors only collect.** They save everything they fetch, make no LLM calls and drop nothing for being irrelevant, so a better prompt can be re-run over old data. See the [collector guide](collect/README.md#adding-a-collector).
2. **The database is the contract.** Layers never call each other; they read from and write to Postgres.
3. **The item is the unit of analysis.** Each item has one row in `analyzable_items` with its state, the output of each stage and the lease of the worker that holds it. A stage writes a state and the next stage's workers look for it, so a crash loses nothing. See [analysis-pipeline.md](docs/designs/analysis-pipeline.md).
4. **Every LLM call is recorded** with its stage and cost, and the daily cap is the sum of those rows.
5. **New code is TypeScript.** There is no Go left in the repo.

The above is in contrast with previous repos, which had their own analysis pipelines for each source, which made adding new sources more difficult and increased the complexity of the repo with each source.

// to do: add table with sources

// to do: explain custos, explain other interesting architectural details

## Interesting functionality

### Daily and weekly reports

// to do

### Map

// to do

### Research

// to do

### Signals

## Roadmap



## Where to read next

| To… | Read |
|---|---|
| Know what is live and what is open | [docs/status.md](docs/status.md) |
| Find a design or a diagram | [docs/README.md](docs/README.md) |
| Add a source | [collect/README.md](collect/README.md) and [collect/new-collector-checklist.md](collect/new-collector-checklist.md) |
| Change the database | [store/README.md](store/README.md) |
| Run or tune the analysis, make a report by hand | [analyze/README.md](analyze/README.md) |
| Set up or deploy the server | [deploy/README.md](deploy/README.md) and [docs/deploy-runbook.md](docs/deploy-runbook.md) |


## License

TBD

## Collaboration

By default this is Sentinel's own repo and customized towards its use case. However, if you would like to use this for something or need help hosting your own version we would like to hear about it: jcambra@sentinel-team.org. 


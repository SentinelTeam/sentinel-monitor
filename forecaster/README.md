# forecaster

A small Python program that forecasts yes/no questions with [forecasting-tools](https://github.com/Metaculus/forecasting-tools), the library behind Metaculus's template bot. Questions go in as JSON and forecasts come out as JSON. It reads no database and stores nothing: [analyze/forecast/versions.ts](../analyze/forecast/versions.ts) chooses the questions, calls it and stores the answers.

![A kept question is forecast in four versions that differ only in what is read first: nothing, the monitor's report, a web report, or both; the same template bot runs five times and the median is the forecast](../docs/img/forecast-versions.png)

It is in Python because the library is. Everything around it is in TypeScript, in [analyze/](../analyze/README.md#forecasts-of-the-questions).

## Prerequisites

- Docker. The library needs Python 3.11 or newer, so the program runs in a container.
- `OPENROUTER_API_KEY`: every model is called through OpenRouter.

## Run

```
docker build -t sentinel-forecaster forecaster
pnpm analyze:forecast-versions -- --version 1
```

On its own, with a request on standard input:

```
docker run --rm -i -e OPENROUTER_API_KEY sentinel-forecaster < request.json
```

The request and the answer are described at the top of [forecast.py](forecast.py). The answer is the one line that starts with `RESULT`; everything else it prints is the library's log.

## What it does

| Version | Reads before forecasting | Where the reading comes from |
|---|---|---|
| 1 | nothing | |
| 2 | the monitor's report | it comes with the question (`monitor`) |
| 3 | a web report | the template's own research step, sent to a model that searches the web (`researcher`) |
| 4 | the monitor's report, then the web report | they come with the question (`monitor`, `web`); a missing web report is written here |

- The forecasting prompt is the template's own, unchanged.
- A question is given as its title, its resolution rule and its deadline. Its background is left out: it was written with the monitor's data and the web.
- Each question is forecast `runs` times. The forecast is the median; `low` and `high` are the smallest and the largest run.
- It sends `parallel` calls at a time. The library sends every run at once, and a provider refuses some of them when the balance is low.

## Changing the library's version

The version is pinned in [requirements.txt](requirements.txt), and stored with every forecast (`FORECASTS.forecaster` in [versions.ts](../analyze/forecast/versions.ts)). Change both together.

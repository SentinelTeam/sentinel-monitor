# swpc

Collects the alerts, watches and warnings of the [NOAA Space Weather Prediction Center](https://www.spaceweather.gov/): geomagnetic storms, solar radiation and radio blackouts. Reads its public JSON file; needs no key.

## Description

Every 15 minutes it downloads `https://services.swpc.noaa.gov/products/alerts.json` (cached for a minute on NOAA's side), reads the alerts issued in the last 7 days, and stores each in `news_articles` with `origin = 'swpc'`. It runs as the `swpc` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:swpc` (it loops until you stop it with Ctrl-C, and finishes the run in progress first).

SWPC has no RSS feed. The file holds the last month, about 86 alerts; the last week had 36 (more than the month's average of 3 a day, because it was an active week). Its X account, @NWSSWPC, is also collected (`collect/twitter`) and posts the same alerts: this is the authoritative copy, with the whole message.

## A message

```
Space Weather Message Code: ALTK05
Serial Number: 2057
Issue Time: 2026 Oct 10 2145 UTC

ALERT: Geomagnetic K-index of 5
Threshold Reached: 2026 Oct 10 2145 UTC
Synoptic Period: 2100-2400
Active Warning: YES
Noaa Scale: G1 - Minor
...
Potential Impacts: Area of impact primarily poleward of 60 degrees Geomagnetic Latitude.
```

The kinds are `ALERT`, `WARNING`, `EXTENDED WARNING`, `WATCH`, `CANCEL WATCH`, `CONTINUED ALERT` and `SUMMARY`. The message code says what is measured (`K04` is a K-index of 4, `EF3` is electron flux, `TIP` is a Type II radio emission, `XM5` is an X-ray flare of M5).

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the file, the interval, how many days to keep |
| `types.ts` | One alert of the file |
| `fetch.ts` | Downloads the file |
| `transform.ts` | Reads a message (code, serial, headline, kind) and turns an alert into a row |
| `main.ts` | The loop: fetch, parse, store, wait. A file where no message can be read is an error: the format has changed |
| `tests/` | The tests, and `alerts.json`: nine real alerts from 2026-10-14 |

Storing is done by `../_shared/save.ts`.

## Final row

| Column | Value |
|---|---|
| `external_id` | the message code, the serial number and the issue time: `WARK04-5435-2026-10-13T20:58:58.750Z`. The serial is not enough: a continued alert is issued again on later days with the same serial, and a correction reuses it. Each issue is a different message, so each is a row |
| `url` | the page that describes these products (`spaceweather.gov/products/alerts-watches-and-warnings`): an alert has no address of its own |
| `title` | the headline: `ALERT: Geomagnetic K-index of 5` |
| `body` | a first line (`NOAA SWPC message ALTK05, serial 2057, issued 2026-10-10 21:45 UTC`) and the message from the headline on, without the code lines and the sentence that points to the scale descriptions |
| `author` | NOAA Space Weather Prediction Center |
| `published_at` | the file's issue time, in UTC (it gives seconds and no time zone) |
| `feed_tags` | `swpc`, `noaa`, `space-weather`, `us-gov` and the kind (`alert`, `extended-warning`, ...) |
| `text_status` | `kept`, already set: the message is all the text there is, and the page every row links to describes the products, not the alert. The text service would otherwise replace the message with that page |

## Things to know

- **Most alerts are routine.** A K-index of 4 or 5 is common and has small effects; a G3 or higher storm, an X-class flare or an S3 radiation storm is not. Nothing is filtered here: stage 1 decides.
- **Continued alerts repeat.** One electron flux alert was issued as "CONTINUED ALERT" on three days running. That is three rows.
- **The old address** `www.swpc.noaa.gov` now redirects to `www.spaceweather.gov`; the JSON file is still on `services.swpc.noaa.gov`.

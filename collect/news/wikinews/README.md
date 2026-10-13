# wikinews

Collects the events of [Wikipedia's current events portal](https://en.wikipedia.org/wiki/Portal:Current_events): a list, one page per day, of what editors thought notable that day, grouped by topic, each with the news sources it cites. Reads it through the MediaWiki API; needs no key.

## Description

Every 3 hours it reads the wikitext of today's page and the two days before it (editors add and fix events for a day or two afterwards) and stores each event in `news_articles` with `origin = 'wikinews'`. It runs as the `wikinews` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:wikinews` (it loops until you stop it with Ctrl-C, and finishes the run in progress first). A day with no page yet (a new day's page can be created late) is skipped.

usul read the same pages through a third-party proxy (`to-rss.xyz`) every 12 hours and stored the cited links. This reads Wikipedia directly and stores the event itself.

## How a page is read

A day page is headings (`'''Armed conflicts and attacks'''`) and nested bullets:

```
'''Armed conflicts and attacks'''
*[[Yemeni civil war (2014–present)|Yemeni civil war]]
**[[Houthi–Saudi conflict]]
***[[October 2026 attacks on Saudi Arabia airports]]
****The [[Houthis]] claim to have attacked … [https://www.reuters.com/world/… (Reuters)]
```

A bullet with bullets under it is a topic. A bullet with none is an event, even at the top level (`*American visual images company [[Getty Images]] announces … [https://… (Reuters)]`). The parser (`transform.ts`) keeps the section and the topics above each event, takes the source links out of its text, and turns the wiki markup into plain text. A real page has 9–18 events.

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the interval, how many days, the user agent |
| `types.ts` | What the parser finds: an event and its sources |
| `fetch.ts` | Names the day page, reads its wikitext, reads the last days with a pause between requests |
| `transform.ts` | Parses a page into events, and turns an event into a `news_articles` row |
| `main.ts` | The loop: fetch, parse, store, wait |
| `tests/` | The tests, and two real day pages (`2026-10-11.wikitext`, `2026-10-12.wikitext`) |

Storing is done by `../_shared/save.ts`.

## Final row

| Column | Value |
|---|---|
| `external_id` | a hash of the day and the first source's URL. Not of the text: editors rewrite the text, and an edited event must stay one row. With no source, of the day and the text |
| `url` | the first cited source, the article itself. With no source, the day's page |
| `title` | the event's first sentence, cut at 200 characters |
| `body` | a first line with the day and where the event sits (`Armed conflicts and attacks › Yemeni civil war › …`), then the event's text, then `Sources: Reuters, The Hill` |
| `published_at` | the start of the day of the page, in UTC: the page says which day, not when |
| `feed_tags` | `wikipedia`, `current-events`, and the section (`armed-conflicts-and-attacks`) |
| `text_status` | `kept`, already set: see below |
| `author`, `lang` | empty, and `en` |

## Things to know

- **The cited article is not fetched for these rows.** The event, in an editor's words, is the text; the article text service would replace it with the article's text, and most of those pages (Reuters, AP) block the server anyway. Rows are inserted as `kept`.
- **The same URL can be two rows.** Reuters and BBC are in our RSS feeds, so an event citing one of their articles has the same `url` as a row from `rss:`. This is on purpose: the Wikipedia row says that editors thought it mattered, and the analysis sees both. If it turns out to cost too much or confuse the reports, skip an event whose url is already stored.
- **Sections are not filtered.** Sports, entertainment and science events are stored too, and stage 1 decides. About 15 events a day.
- **The user agent** is generic. Wikimedia asks API clients to say who they are; set `WIKIPEDIA_USER_AGENT` in `.env` to add a contact.

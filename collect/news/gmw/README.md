# gmw

Collects the military news of [Guangming Daily](https://mil.gmw.cn/) (光明日报, a Chinese state-run newspaper), in Chinese. It has no RSS feed, so the collector reads the section's front page.

## Description

Every 6 hours it downloads `https://mil.gmw.cn/`, picks the article links dated in the last 3 days (Beijing days), and stores each in `news_articles` with `origin = 'gmw'`, `lang = 'zh'` and no body. The article text service then fetches each article's page and writes its text into `body`, the way it does for RSS rows that have only a headline. It runs as the `gmw` service in `deploy/docker-compose.yml` (one database connection), or by hand with `pnpm collect:gmw` (it loops until you stop it with Ctrl-C, and finishes the run in progress first).

usul scraped the front page every 12 hours, followed every link itself (5–7 seconds between requests) and kept the last 2 days; eye-of-sauron also translated. This leaves the fetching of articles to the text service, which read 26 of 28 articles in a test, and does not translate: the Hindi and Russian feeds are stored untranslated too.

The front page lists about 10–15 new articles a day. It also links older ones (September's, in a copy from 14 October) and a few in other sections of the newspaper (`news.gmw.cn`); both are left out.

## Files

| File | What it's for |
|---|---|
| `config.ts` | The settings: the page, the interval, how many days to keep |
| `types.ts` | An article link found on the page |
| `fetch.ts` | Downloads the front page |
| `transform.ts` | Reads the page into article links (with `linkedom`), keeps the recent ones, and turns a link into a row |
| `main.ts` | The loop: fetch, parse, store, wait. A page with no article links is an error, not a quiet day: the layout has changed |
| `tests/` | The tests, and `front.html`: the front page as downloaded on 2026-10-14 |

Storing is done by `../_shared/save.ts`; the text is filled in by `../../news_text/`.

## Final row

| Column | Value |
|---|---|
| `external_id` | the article's number in its address (`39045152` in `…/content_39045152.htm`) |
| `url` | `https://mil.gmw.cn/2026-10/14/content_39045152.htm` |
| `title` | the link's text on the front page, in Chinese |
| `body` | empty at first; the text service writes the article's text |
| `published_at` | the start of the day in the address, Beijing time (16:00 UTC the day before): the page gives no time |
| `feed_tags` | `gmw`, `china`, `military`, `state-media` |
| `lang` | `zh` |

## Things to know

- **Some articles are photo captions.** Pictures from Xinhua with two lines of text come out at 450–700 characters, and 2 of 28 were too short and stayed title-only. Stage 1 should score them low.
- **The same story can be there twice,** with different titles (“长城-2026”反恐国际论坛在北京开幕 and …在京开幕). They are two articles on the site, so two rows.
- **Only the front page.** The other pages of the military section are not read.
- **No politeness delay of our own.** The text service fetches the articles of one run (about 10) without a pause between them. status.md lists per-site politeness as not done; at this volume it does not matter.

## Check after deploy

*Review note, 2026-10-14: delete once reviewed.* Stage 1 on Chinese text has not been tried. After a day, look at the scores of the `gmw`, `rss:bbc-chinese` and `rss:rfi-chinese` rows. If it scores them oddly (everything low, or everything high), the next step is a translation step before stage 1.

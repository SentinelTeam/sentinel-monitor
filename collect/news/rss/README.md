# rss

Collects the articles that websites publish through RSS or Atom feeds: AI labs, government sites, news outlets, blogs.

## What a feed is

A feed is a web address that returns one small XML file listing a site's newest posts, in a format made for programs. Instead of loading a site and guessing which part is an article, a program asks the feed and gets a clean list: title, link, date, a summary.

There are two formats, **RSS** and **Atom**. They say the same things with different tag names, and `rss-parser` (the library `fetch.ts` uses) reads both and gives one shape back. You rarely need to care which one a site uses.

A feed looks like this (RSS, shortened):

```xml
<rss version="2.0">
  <channel>
    <title>Example site</title>
    <item>
      <title>A post title</title>
      <link>https://example.com/posts/a-post</link>
      <guid>https://example.com/?p=123</guid>
      <pubDate>Wed, 07 Oct 2026 20:05:21 +0000</pubDate>
      <description>A short summary, or the whole post.</description>
    </item>
    <!-- more <item> blocks, newest first -->
  </channel>
</rss>
```

In Atom the list is a `<feed>` of `<entry>` blocks, the date is `<updated>` or `<published>`, and the id is `<id>` instead of `<guid>`.

Each `<item>` (or `<entry>`) is what we call an item. The ones we use:

| In the feed | What it is |
|---|---|
| `title` | the post's title |
| `link` | the post's address |
| `guid` (Atom: `id`) | an id the site gives the post. It should never change, but sites use it differently: a URL, a number, or nothing |
| `pubDate` (Atom: `published` or `updated`) | when it was published |
| `description` / `content` | a summary or the full text, depending on the site |
| `creator` / `author` | who wrote it, if the site says |

## What we keep

One item becomes one row in `news_articles`:

| Column | Comes from |
|---|---|
| `url` | the `link`, with tracking parameters (`utm_*` and similar) removed |
| `external_id` | the `guid`; when there isn't a usable one, a hash of the `url` |
| `title` | the `title`, as plain text |
| `body` | the summary or content, as plain text |
| `published_at` | the date; if it is missing or in the future, the time we fetched it |
| `author` | the author, if any |
| `origin`, `feed_tags`, `lang` | from the feed's entry in `config.ts`, not from the feed itself |
| `published_at` | the item's date, in UTC. A feed whose dates are a bare local time with no time zone (ECNS: `2026-10-14 22:06:06`, Beijing time) needs `utcOffset: '+08:00'` in its entry. Without it the date is read in the time zone of the machine, which is wrong, and the recent items look like they are in the future and get the fetch time. A missing date or one in the future (some feeds schedule posts) also gets the fetch time |

## Looking at a feed

To see what a feed contains, and what we would store, without writing anything:

```bash
pnpm collect:rss:probe -- https://feeds.bbci.co.uk/news/world/rss.xml
pnpm collect:rss:probe -- "White House presidential actions"
```

To see the raw XML:

```bash
curl -s https://feeds.bbci.co.uk/news/world/rss.xml | head -40
```

## Adding a feed

A feed that works like the others is one entry in `config.ts`:

```ts
{ name: 'Example', url: 'https://example.com/feed.xml', origin: 'rss:example', tags: ['news'] },
```

Run the probe on it first. A site that needs different code is not a line of config; see [../../README.md](../../README.md).

## Files

| File | What it's for |
|---|---|
| `config.ts` | the list of feeds |
| `google-alerts.ts` | the 18 Google Alerts feeds, generated from a list of keywords (see below) |
| `feed.ts` | the `Feed` type and the builder that turns a feed item into a `news_articles` row |
| `fetch.ts` | downloads a feed and parses it into items |
| `transform.ts` | decides the item's URL and id (normal feeds, and Google Alerts), then builds the row with `feed.ts` |
| `collect.ts` | one pass over the list: fetch each feed, transform, store, print a summary |
| `main.ts` | the loop: every 30 minutes, fetch every enabled feed and store the new items |
| `probe.ts` | looks at one feed (see above) |
| `tests/` | the tests |

The insert into `news_articles` is in `../_shared/save.ts`, shared with GDELT.

## Google Alerts

A Google Alert is an ordinary Atom feed: you give Google a keyword and it publishes a feed of the news it finds. We have 18 of them (`google-alerts.ts`), stored with `origin = 'galerts'` and the keyword as a tag. Two things differ from a normal feed, so those feeds carry `identity: 'google-alerts'`:

- **The link is a redirect.** Google wraps each link in a google.com address, and the real article is in its `url` parameter. We unwrap it.
- **The guid isn't the article's.** It identifies the alert entry, so the same article found by two alerts has two guids. We use a hash of the article's URL as the id instead, and `_shared/save.ts` merges the keyword tags into one row.

In a survey of all 18 on 2026-10-07, each returned at most 20 items, which for the busiest covered only 3 to 6 hours; about 28% of the links were YouTube, Facebook, Reddit, Instagram or LinkedIn posts, not news articles.

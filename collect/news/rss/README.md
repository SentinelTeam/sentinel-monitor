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
| `fetch.ts` | downloads a feed and parses it into items |
| `transform.ts` | turns an item into a `news_articles` row |
| `main.ts` | the loop: every 30 minutes, fetch every enabled feed and store the new items |
| `probe.ts` | looks at one feed (see above) |
| `tests/` | the tests |

The shared pieces (the row builder, the pass over a list of feeds, the insert) are in `../_shared/`. Google Alerts is also an RSS feed, but it has its own folder, [`../galerts/`](../galerts/), because its links and ids work differently.

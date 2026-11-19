# forums

Collects the posts and comments of **LessWrong** and the **EA Forum**, through the public GraphQL endpoint both forums have (they run the same software, ForumMagnum). Needs no key.

## Description

Every 30 minutes, for each forum, it reads back the last 48 hours:

1. The newest posts (`posts`, view `new`), stored in `news_articles` with `origin = 'lesswrong'` or `'ea-forum'`, `external_id` = the forum's post id, `url` = the forum's page, `text_status = 'kept'` (we hold the whole text, so the article text service has nothing to fetch).
2. The newest comments (`comments`, view `recentComments`), stored in `forum_comments` (migration `0025`), each pointing at its post. A comment on a post older than 48 hours makes the collector fetch that post first, so the comment always has its thread; those old posts fall outside the analysis's 7-day window and are not judged.

Everything is stored: there is no score or topic cut. Stage 1 does the filtering, as for the other sources. Stored rows are left alone, so the overlap costs nothing and a run that was down heals on the next one. A first run takes about a minute, a run with nothing new about 15 s (the old posts of the comments are the slow part).

**The Alignment Forum is not a third collector.** It is a view of LessWrong: the same post has the same id on both, and LessWrong marks it `af: true`. Collecting both would store everything twice. Posts that are on the Alignment Forum get the tag `alignment-forum` in `feed_tags`; their comments are in `forum_comments` like the rest (the tag is on their post).

Things found while building it, so nobody has to find them again:

- **`plaintextMainText` is cut at 2000 characters** by the forums, on posts and comments. The body is the `markdown` field instead: whole, with paragraphs, headings and the LaTeX source of equations (the HTML has the math as `<style>` blocks and `mjx` tags). Images are taken out of it.
- A link post has a short body; the page it links to is added as a last line (`Link: …`). That page's text is not fetched.
- A post or comment that was deleted or retracted, a draft, and a comment with no text are not stored.
- The score of a comment is the karma at the first time we saw it; it is not refreshed.
- A post id the forum answers with `app.missing_document` is not an error; its comments are skipped (and asked about again on each run, which is the 10 or so skipped per run).

## Files

| File | What it's for |
|---|---|
| `config.ts` | The forums, the interval, the look-back window, the page sizes |
| `types.ts` | The fields of the GraphQL answer that we read |
| `fetch.ts` | The queries: posts and comments paged back from the newest, one post by id |
| `transform.ts` | Turns a post into a `news_articles` row and a comment into a `forum_comments` row |
| `store.ts` | The database side, behind a small `Store` interface |
| `collect.ts` | One run over one forum (posts, then comments, with the late posts) |
| `main.ts` | The loop: both forums, wait; a failing forum does not stop the other |
| `tests/` | The tests, and `sample.lesswrong.json`: real posts and comments from 2026-11-19 |

Run by hand with `pnpm collect:forums` (it loops until Ctrl-C and finishes the run in progress first).

## Not done

The analysis does not read `forum_comments` yet: the queue, stages, API and Browse know only the older kinds of item (see "Changing the schema" in [../../store/README.md](../../store/README.md)). Until that is done the comments are stored but never judged, and the posts are judged as any news article.

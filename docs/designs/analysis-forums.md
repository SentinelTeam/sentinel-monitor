# Analysis of forum comments (LessWrong, EA Forum)

The collector ([collect/forums](../../collect/forums/README.md)) stores posts in `news_articles` and comments in `forum_comments`. **Posts need nothing**: they are news articles, already queued, judged and reported like any other. This page is about the comments, which are a new kind of item, `forum_comment` (key letter `f`).

## How a comment is judged

Like a Reddit comment, with the same parts, and nothing new in the model's job:

- **Its own item** in `analyzable_items` (column `forum_comment_id`, migration `0027`), queued by the enqueue step, claimed by stage 1 and stage 2 by kind.
- **The post is its context.** Stage 1 shows the model a "context only, do not label" line with the post's title and the first 300 characters of its text (`PIPELINE.forums.postChars`), then the comment. The post is a news article, so its key is `n<id>`; the grouping code already handled "a comment whose post is not in the batch" and needed no change.
- **Pass mark.** A comment needs the score `commentOwnScore` (8) of its own unless its post is in play (`pending_2`, `ready` or `reported`: `postsInPlay` now also looks up news articles), as for Reddit.
- **Stale after a day** (`commentMaxAgeHours`), at enqueue and again when stage 1 takes it.
- **No Custos prefilter.** `PIPELINE.commentPrefilter` was measured on Reddit comments only; a forum comment is always asked. Forum comments are about 500 a day for both forums, so the cost is small.
- **Order.** `kindPriority` puts `forum_comment` after `reddit_post` and before 4chan and Reddit comments: a forum comment is rarer and denser than either.
- **Prompt.** The ordinary triage and review prompts, with no addendum yet (4chan has one). Whether a forum addendum is needed (these are essays and replies of a community that argues about AI risk, where "important" differs from news) is untested.

## The switch

Off unless `ANALYSIS_FORUMS=on` (`PIPELINE.forums.enabled`), as `ANALYSIS_CHAN` is: the code and migration `0027` can be deployed first. While it is off the comments are stored and shown in Browse (that reads the source tables), and not queued. When turned on, only comments collected in the last 24 hours are queued first (`firstRunLookbackHours`); older ones are history.

**Do not turn it on before slice 2 is done** (below): a kept comment would reach the reports and the API, which do not know the kind.

## Slices

1. **Core: built 2026-11-19.** Schema and migration `0027` (`analyzable_items` and `item_labels`; `NOT VALID` constraints as in `0008`), the item loader and rules (`analyze/items.ts`), enqueue, queue, triage grouping and rendering, stage 1 (stale rule, posts in play, no prefilter), stage 2 rendering, Browse (`/items`, the page, the kind filter), the contract's kind list. Tests: `analyze/tests/forum-comments.int.test.ts`.
2. **Output: not built.** Every place that picks a source, title or link by kind in SQL (`CASE kind WHEN …` falls through to `'@' || author`, which is null for a comment): `analyze/steps/report.ts` (source, title, link, the link a comment cites), `places.ts`, `novelty.ts`, `lib/find-items.ts`, `api/map.ts`, `api/possibly-new.ts`, `api/country-leads.ts`, the weekly (`weekly.ts`), the lookup and research tools and their citation patterns (`[ncptx…]` in `lib/lookup.ts`, `research/cite.ts`, `research/loop.ts`, `research/score.ts`, `frontend/ask/lookup.ts` do not know `f`), and the labels of the kind on the frontend (`research.ts`, `ResearchDetail.tsx`, `AnalysisUsage.tsx`). `story_items` (the old stories layer, which no longer runs) was not given the column.
3. **Then:** turn `ANALYSIS_FORUMS=on`, look at the first day of verdicts, and decide on a forum addendum to the prompts.

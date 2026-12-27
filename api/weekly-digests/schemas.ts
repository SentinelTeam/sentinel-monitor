// The shapes of the Weekly's responses: GET /weekly-digests and GET /weekly-digests/:date.
import { z } from 'zod';
import { BetterSource } from '../../analyze/steps/report-schema';
import { WeeklyContent } from '../../analyze/steps/weekly-schema';
import { Count, Day, Time } from '../lib/schemas';

export const WeeklyDigestSummary = z.strictObject({
  id: z.number().int(),
  weekEnd: Day, // the date of the last daily report in the week
  createdAt: Time,
  days: Count,
  points: Count, // daily points it was built from
  storylines: Count,
  sections: Count,
  summary: z.string(),
});

// One entry per week, newest first: the newest report of each week.
export const WeeklyDigestList = z.strictObject({ digests: z.array(WeeklyDigestSummary) });

// A storyline refers to daily points by (digestId, pointId); `points` says what each one is, so a page can name and link it.
// Keyed "<digestId>/<pointId>".
export const WeeklyDigest = z.strictObject({
  id: z.number().int(),
  weekEnd: Day,
  createdAt: Time,
  report: WeeklyContent,
  // sources: the distinct items behind the daily point, by kind (Reddit counts posts and comments; chan is 4chan posts; forums is LessWrong and EA Forum comments).
  // items: those items, to link straight to each source (most important first).
  points: z.record(
    z.string(),
    z.strictObject({
      date: Day,
      headline: z.string(),
      betterSource: BetterSource.optional(), // the article from a good outlet the daily report found for the point by a web search: its main source
      sources: z.strictObject({ news: Count, tweets: Count, reddit: Count, chan: Count, forums: Count.optional() }),
      items: z.array(
        z.strictObject({
          key: z.string(), // "<daily digest id>/<item key>": what a citation in the weekly refers to
          kind: z.enum(['news_article', 'reddit_post', 'reddit_comment', 'tweet', 'chan_post', 'forum_comment']),
          source: z.string(),
          title: z.string(), // the item's title, or the start of its summary when it has none (tweets, comments)
          url: z.string().nullable(),
          discussionUrl: z.string().nullable(),
          urlFoundBy: z.literal('search').optional(), // `url` was found by a web search and picked by a model: to be checked
          publishedAt: Time,
          importance: z.number().int().min(1).max(10),
        }),
      ),
    }),
  ),
  // Only with ?clusters=1. Blocks of similar storylines within a desk, by the desk's key (clusters.ts): each block is a list of storyline ids, in the order
  // to read them, and blocks about related things are next to each other. A way to order a desk; the report's own order is in
  // `report`. A desk that is small or has nothing alike is left out, and so is a storyline none of whose items has a vector.
  clusters: z.record(z.string(), z.array(z.array(z.string()))).optional(),
});

// The items of one source in a weekly (GET /weekly-digests/:date/items?source=), most important first: what the weekly says of each
// item, with what the daily report knows more (the summary, why it got its importance, its scopes) and the storyline it sits in.
// `source` is a group: a news feed, or "X", "Reddit", "4chan" (api/lib/source-group.ts).
export const WeeklySourceItems = z.strictObject({
  weekEnd: Day,
  source: z.string(),
  items: z.array(
    WeeklyDigest.shape.points.valueType.shape.items.element.omit({ urlFoundBy: true }).extend({
      summary: z.string(),
      reason: z.string().optional(),
      scopes: z.array(z.string()),
      storyline: z.strictObject({ id: z.string(), headline: z.string(), desk: z.string() }), // desk: its label, as the page shows it
    }),
  ),
  scopeLabels: z.record(z.string(), z.string()), // the readable name of each scope the items carry
});

export type WeeklyDigestSummary = z.infer<typeof WeeklyDigestSummary>;
export type WeeklySourceItems = z.infer<typeof WeeklySourceItems>;
export type WeeklyDigest = z.infer<typeof WeeklyDigest>;

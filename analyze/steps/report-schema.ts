// The shape of a daily report as stored in digests.content (validated before it is written).
import { z } from 'zod';

const ItemId = z.string(); // analyzable_items.id as text: the key of `items`

export const ReportItem = z.strictObject({
  kind: z.enum(['news_article', 'reddit_post', 'reddit_comment', 'tweet', 'chan_post', 'forum_comment']),
  source: z.string(),
  title: z.string().nullable(),
  url: z.string().nullable(), // where the item is: the article a Reddit post links to, the tweet, the news article
  discussionUrl: z.string().nullable().optional(), // a Reddit post's own page, when `url` is something else; otherwise null (absent in the first report)
  urlFoundBy: z.literal('search').optional(), // `url` was found by a web search and picked by a model, not read from the item: to be checked
  publishedAt: z.iso.datetime(),
  summary: z.string(),
  importance: z.number().int().min(1).max(10),
  reason: z.string().optional(), // why stage 2 gave that importance (absent in the first report)
  scopes: z.array(z.string()),
});

// A news article from a good outlet (analyze/lib/outlets.ts) that reports the event of a point, found by a web search and picked by a
// model (analyze/steps/better-sources.ts). Not an item: nothing collected it, and no stage judged it. To be shown as the point's main source.
export const BetterSource = z.strictObject({
  title: z.string(),
  url: z.string(),
  site: z.string(), // the outlet's site, without www.: "reuters.com"
});

export const ReportPoint = z.strictObject({
  id: z.string(), // "<desk>.<n>", e.g. "military.2"
  headline: z.string(),
  text: z.string(),
  items: z.array(ItemId).min(1), // keys of `items`
  betterSource: BetterSource.optional(), // only on a point that listed no good outlet and for which the search found one
});

export const ReportSection = z.strictObject({
  desk: z.string(), // a scope, or "other"
  label: z.string(),
  points: z.array(ReportPoint).min(1),
});

export const ReportContent = z
  .strictObject({
    version: z.literal(1),
    date: z.iso.date(), // the day the report's window ends on
    window: z.strictObject({ start: z.iso.datetime(), end: z.iso.datetime() }),
    generatedAt: z.iso.datetime(),
    summary: z.string(), // the day in brief; empty when the model could not write it
    top: z.array(z.string()), // point ids
    sections: z.array(ReportSection).min(1),
    items: z.record(ItemId, ReportItem),
    counts: z.strictObject({ items: z.number().int(), points: z.number().int(), sections: z.number().int() }),
  })
  .superRefine((r, ctx) => {
    // Every link in the report must lead to an item that is in it.
    const points = new Set<string>();
    for (const s of r.sections)
      for (const p of s.points) {
        points.add(p.id);
        for (const i of p.items)
          if (!(i in r.items)) ctx.addIssue({ code: 'custom', message: `point ${p.id} links to unknown item ${i}` });
      }
    for (const t of r.top)
      if (!points.has(t)) ctx.addIssue({ code: 'custom', message: `top links to unknown point ${t}` });
  });

export type ReportContent = z.infer<typeof ReportContent>;
export type ReportItem = z.infer<typeof ReportItem>;
export type BetterSource = z.infer<typeof BetterSource>;

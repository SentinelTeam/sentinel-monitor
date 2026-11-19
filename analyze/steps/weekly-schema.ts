// The shape of a weekly report as stored in weekly_digests.content (validated before it is written).
// A weekly report is built from the daily digests, so it keeps no items: a point refers to a daily digest and one of its points.
import { z } from 'zod';

export const WeeklyPointRef = z.strictObject({
  digestId: z.number().int(), // digests.id of the daily report
  pointId: z.string(), // the point's id in that report, e.g. "military.2"
});

// Where a storyline's evidence comes from, counted over the distinct items behind its daily points.
export const WeeklySources = z.strictObject({
  news: z.number().int().nonnegative(),
  tweets: z.number().int().nonnegative(),
  reddit: z.number().int().nonnegative(), // posts and comments
  chan: z.number().int().nonnegative().optional(), // 4chan posts: absent in the weeklies made before 2026-10-16
  forums: z.number().int().nonnegative().optional(), // LessWrong and EA Forum comments: absent in the weeklies made before the forums were analysed
  names: z.array(z.string()).max(6), // the most frequent sources: "rss:ndtv", "r/worldnews", "@acct"
});

// A sentence and the sources that support it, best first. A source is the key of an item: "<daily digest id>/<item key>".
// The model matched them; the job checks only that each was offered to it for this storyline.
export const WeeklyClaim = z.strictObject({
  text: z.string(),
  sources: z.array(z.string()).max(3),
});

export const WeeklyStoryline = z.strictObject({
  id: z.string(), // "<desk>.<n>", in the order shown: highest severity first
  headline: z.string(),
  text: z.string(), // with `claims`, the claims' sentences in a row
  claims: z.array(WeeklyClaim).optional(), // the same text sentence by sentence, with sources: only for the top storylines
  // Computed from the items behind it, not written by the model. Absent in the first weekly report ever made.
  severity: z.number().int().min(1).max(10).optional(), // the highest importance among its items
  regions: z.array(z.string()).optional(), // countries its items are about, most frequent first (names, e.g. "Iran")
  sources: WeeklySources.optional(),
  dates: z.array(z.iso.date()).min(1), // the days of the daily reports it comes from, oldest first
  points: z.array(WeeklyPointRef).min(1),
});

export const WeeklySection = z.strictObject({
  desk: z.string(),
  label: z.string(),
  storylines: z.array(WeeklyStoryline).min(1),
});

export const WeeklyContent = z
  .strictObject({
    version: z.literal(1),
    topic: z.string().optional(), // set on a topic weekly ("ai"); absent on the general one
    weekEnd: z.iso.date(), // the date of the last daily report in it
    days: z.array(z.strictObject({ date: z.iso.date(), digestId: z.number().int() })).min(1), // the daily reports it was built from
    generatedAt: z.iso.datetime(),
    summary: z.string(), // the week in brief; empty when the model could not write it
    summaryClaims: z.array(WeeklyClaim).optional(), // the summary sentence by sentence, with sources
    themes: z.array(WeeklyClaim).optional(), // topic weeklies: the week's key themes, one sentence each, with sources
    bottomLine: z.array(WeeklyClaim).optional(), // topic weeklies: the closing paragraph, sentence by sentence, with sources
    top: z.array(z.string()), // storyline ids
    sections: z.array(WeeklySection).min(1),
    counts: z.strictObject({
      days: z.number().int(),
      points: z.number().int(),
      storylines: z.number().int(),
      sections: z.number().int(),
    }),
  })
  .superRefine((w, ctx) => {
    const digests = new Set(w.days.map((d) => d.digestId));
    const dates = new Set(w.days.map((d) => d.date));
    const storylines = new Set<string>();
    for (const s of w.sections)
      for (const l of s.storylines) {
        storylines.add(l.id);
        for (const p of l.points)
          if (!digests.has(p.digestId))
            ctx.addIssue({
              code: 'custom',
              message: `storyline ${l.id} refers to digest ${p.digestId}, which is not one of the week's`,
            });
        for (const d of l.dates)
          if (!dates.has(d))
            ctx.addIssue({
              code: 'custom',
              message: `storyline ${l.id} has date ${d}, which is not one of the week's`,
            });
      }
    for (const t of w.top)
      if (!storylines.has(t)) ctx.addIssue({ code: 'custom', message: `top refers to unknown storyline ${t}` });
  });

export type WeeklyContent = z.infer<typeof WeeklyContent>;

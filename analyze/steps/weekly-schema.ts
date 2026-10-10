// The shape of a weekly report as stored in weekly_digests.content (validated before it is written).
// A weekly report is built from the daily digests, so it keeps no items: a point refers to a daily digest and one of its points.
import { z } from 'zod';

export const WeeklyPointRef = z.strictObject({
  digestId: z.number().int(), // digests.id of the daily report
  pointId: z.string(), // the point's id in that report, e.g. "military.2"
});

export const WeeklyStoryline = z.strictObject({
  id: z.string(), // "<desk>.<n>"
  headline: z.string(),
  text: z.string(),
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
    weekEnd: z.iso.date(), // the date of the last daily report in it
    days: z.array(z.strictObject({ date: z.iso.date(), digestId: z.number().int() })).min(1), // the daily reports it was built from
    generatedAt: z.iso.datetime(),
    summary: z.string(), // the week in brief; empty when the model could not write it
    top: z.array(z.string()), // storyline ids
    sections: z.array(WeeklySection).min(1),
    counts: z.strictObject({ days: z.number().int(), points: z.number().int(), storylines: z.number().int(), sections: z.number().int() }),
  })
  .superRefine((w, ctx) => {
    const digests = new Set(w.days.map((d) => d.digestId));
    const dates = new Set(w.days.map((d) => d.date));
    const storylines = new Set<string>();
    for (const s of w.sections)
      for (const l of s.storylines) {
        storylines.add(l.id);
        for (const p of l.points) if (!digests.has(p.digestId)) ctx.addIssue({ code: 'custom', message: `storyline ${l.id} refers to digest ${p.digestId}, which is not one of the week's` });
        for (const d of l.dates) if (!dates.has(d)) ctx.addIssue({ code: 'custom', message: `storyline ${l.id} has date ${d}, which is not one of the week's` });
      }
    for (const t of w.top) if (!storylines.has(t)) ctx.addIssue({ code: 'custom', message: `top refers to unknown storyline ${t}` });
  });

export type WeeklyContent = z.infer<typeof WeeklyContent>;

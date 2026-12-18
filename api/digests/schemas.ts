// The shapes of the Digest's responses: GET /digests and GET /digests/:date.
import { z } from 'zod';
import { ReportContent, ReportItem } from '../../analyze/steps/report-schema';
import { Count, Day, Time } from '../lib/schemas';

export const DigestSummary = z.strictObject({
  id: z.number().int(),
  date: Day, // the day the report's window ends on
  createdAt: Time,
  items: Count,
  points: Count,
  sections: Count,
  summary: z.string(), // the day in brief; empty when the model could not write it
});

// One entry per date, newest first: the newest report of each date.
export const DigestList = z.strictObject({ digests: z.array(DigestSummary) });

// The readable name of each scope the items carry ("country:IRN" → "Iran", "ai" → "AI"), so a page can show an item's scopes as tags
// without a table of countries of its own.
const ScopeLabels = z.record(z.string(), z.string());

export const Digest = z.strictObject({
  id: z.number().int(),
  date: Day,
  createdAt: Time,
  report: ReportContent,
  scopeLabels: ScopeLabels.optional(), // of the scopes of the report's items; the API always sends it
});

// An item that passed both checks in the day of a report and is not in it: the report takes only the items PIPELINE.reportPass lets in
// (importance 7 or more, and the 6s stage 1 also scored high), and the rest are kept but in no report. The same fields as an item of the report, so a page shows both alike.
export const KeptItem = ReportItem.omit({ urlFoundBy: true }).extend({
  id: z.string(), // analyzable_items.id as text, as the keys of a report's `items`
  reportDate: Day.nullable(), // the date of the other report it is in; null when it is in none (yet)
});

// The kept items of the day of one report that the report does not have, most important first.
export const DigestKept = z.strictObject({ date: Day, items: z.array(KeptItem), scopeLabels: ScopeLabels });

export type DigestSummary = z.infer<typeof DigestSummary>;
export type KeptItem = z.infer<typeof KeptItem>;
export type DigestKept = z.infer<typeof DigestKept>;
export type Digest = z.infer<typeof Digest>;

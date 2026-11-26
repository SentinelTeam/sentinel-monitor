// The shapes of the Digest's responses: GET /digests and GET /digests/:date.
import { z } from 'zod';
import { ReportContent } from '../../analyze/steps/report-schema';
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

export const Digest = z.strictObject({ id: z.number().int(), date: Day, createdAt: Time, report: ReportContent });

export type DigestSummary = z.infer<typeof DigestSummary>;
export type Digest = z.infer<typeof Digest>;

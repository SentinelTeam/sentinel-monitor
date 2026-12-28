// The shape of GET /trends.
import { z } from 'zod';

export const TrendsTopic = z.strictObject({
  key: z.string(), // the topic as the analysis tags it: "ai"
  name: z.string(), // "AI"
  // counts[i][w]: the items rated thresholds[i] or more that were published in weeks[w]
  counts: z.array(z.array(z.number().int().nonnegative())),
});
export const TrendsResponse = z.strictObject({
  weeks: z.array(z.iso.date()), // the Monday of each week (UTC), oldest first; only weeks that are over
  thresholds: z.array(z.number().int()), // the least importance of each row of counts: 6, 7, 8, 9
  topics: z.array(TrendsTopic),
});
export type TrendsTopic = z.infer<typeof TrendsTopic>;
export type TrendsResponse = z.infer<typeof TrendsResponse>;

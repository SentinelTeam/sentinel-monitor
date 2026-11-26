// The shapes of GET /possibly-new and GET /possibly-new-chan.
import { z } from 'zod';
import { MapCountryItem } from '../map/schemas';

// possibly new: GET /possibly-new, the kept items that nothing earlier resembles (docs/designs/new-kind.md)

// A flagged item: its card (as the map lists it), how alike its closest earlier kept item is (cosine, 1 is the same text), and that earlier item.
export const PossiblyNewItem = MapCountryItem.extend({
  similarity: z.number(),
  nearest: MapCountryItem.nullable(), // null when the earlier item has since been deleted
});
export const PossiblyNewResponse = z.strictObject({
  days: z.number().int(),
  share: z.number(), // the rule: the top this share by novelty of the last baselineDays days, among items rated minImportance or more
  minImportance: z.number().int(),
  baselineDays: z.number().int(),
  items: z.array(PossiblyNewItem),
});
export type PossiblyNewItem = z.infer<typeof PossiblyNewItem>;
export type PossiblyNewResponse = z.infer<typeof PossiblyNewResponse>;

// possibly new on 4chan: GET /possibly-new-chan, the first posts of threads that nothing earlier resembles, no model having judged them

// Analysts only: the text is 4chan's own, as written, not a summary. `nearest` is the closest earlier thing (a kept item or an earlier opener).
export const ChanNearest = z.strictObject({
  source: z.string(),
  title: z.string().nullable(),
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: z.string(),
});
export const ChanNewItem = z.strictObject({
  id: z.number().int(),
  board: z.string(),
  subject: z.string().nullable(),
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: z.string(),
  similarity: z.number(),
  nearest: ChanNearest.nullable(),
});
export const ChanNewResponse = z.strictObject({
  days: z.number().int(),
  share: z.number(), // the rule: the top this share by novelty of the last baselineDays days
  baselineDays: z.number().int(),
  items: z.array(ChanNewItem),
});
export type ChanNewItem = z.infer<typeof ChanNewItem>;
export type ChanNewResponse = z.infer<typeof ChanNewResponse>;

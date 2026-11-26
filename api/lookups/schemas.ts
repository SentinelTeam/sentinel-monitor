// The shapes of /lookups: an event lookup, its answer and the items found.
import { z } from 'zod';
import { Count, ItemKind, Time } from '../lib/schemas';

export const LookupStatus = z.enum(['queued', 'working', 'done', 'failed', 'cancelled']);

export const LookupSummary = z.strictObject({
  id: z.number().int(),
  createdAt: Time,
  description: z.string(),
  days: z.number().int(),
  status: LookupStatus,
  found: Count, // items the search handed to the model
  costUsd: z.number(),
  error: z.string().nullable(),
});

// An item the search found: what the model read, and where to read it.
export const LookupItem = z.strictObject({
  key: z.string(), // n12, p3, c9, t5, x7: what the answer cites
  kind: ItemKind,
  source: z.string(), // the feed, "r/subreddit", "@author" or "4chan/board"
  title: z.string().nullable(),
  summary: z.string(), // the stage 2 summary (a model's, not the original text)
  url: z.string().nullable(),
  discussionUrl: z.string().nullable(),
  publishedAt: Time,
  lang: z.string().nullable(),
  similarity: z.number().nullable(), // cosine to the description; null when only the word search found it
  copies: z.number().int().min(1), // 1, or how many items had this same headline (syndicated copies are shown once)
  cited: z.boolean(), // the answer cites it
});

export const LookupResult = z.strictObject({
  summary: z.string(), // "## " headings, paragraphs and "- " lines; "[n12]" marks the item behind a sentence
  items: z.array(LookupItem), // newest first
});

export const Lookup = z.strictObject({ ...LookupSummary.shape, result: LookupResult.nullable() });
export const LookupList = z.strictObject({ lookups: z.array(LookupSummary) });
export const LookupCreated = z.strictObject({ id: z.number().int() });

export type LookupSummary = z.infer<typeof LookupSummary>;
export type LookupItem = z.infer<typeof LookupItem>;
export type Lookup = z.infer<typeof Lookup>;

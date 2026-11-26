// The shapes of GET /items: the stored items of every source, newest first.
import { z } from 'zod';
import { ItemKind, Time } from '../lib/schemas';

export const BrowseItem = z.strictObject({
  key: z.string(), // n12, p3, c9, t5, x7: the kind's letter and the id, as the reports and the asks cite them
  kind: ItemKind,
  source: z.string(), // the feed, "r/subreddit", "@author" or "4chan/board"
  title: z.string().nullable(),
  body: z.string().nullable(), // the start of the text (at most 1,500 characters)
  author: z.string().nullable(),
  context: z.string().nullable(), // what a comment or reply answers (its post's title, its thread's subject), or "retweeted by @x"
  url: z.string().nullable(),
  publishedAt: Time,
  lang: z.string().nullable(),
});
export const BrowseItemList = z.strictObject({ items: z.array(BrowseItem) });
export type BrowseItem = z.infer<typeof BrowseItem>;

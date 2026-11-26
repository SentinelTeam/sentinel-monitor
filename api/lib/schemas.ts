// The pieces every feature's schemas are made of.
import { z } from 'zod';

export const Time = z.iso.datetime(); // ISO 8601 in UTC, e.g. 2026-10-04T20:39:05.000Z
export const Day = z.iso.date(); // YYYY-MM-DD
export const Count = z.number().int().nonnegative();

export const ItemKind = z.enum([
  'news_article',
  'reddit_post',
  'reddit_comment',
  'tweet',
  'chan_post',
  'forum_comment',
]);
export type ItemKind = z.infer<typeof ItemKind>;

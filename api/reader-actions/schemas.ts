// The shape of what POST /reader-actions takes.
import { z } from 'zod';

// What can be reported; what each one is, is said at the table (store/schema/reader-actions.ts).
export const READER_ACTIONS = [
  'mark',
  'unmark',
  'copy',
  'download',
  'card',
  'minutes',
  'read',
  'unread',
  'filter',
  'open',
  'view',
  'expand',
] as const;

// One thing a person did. `target` is the id of what it was done to, as the pages name it ("day:2026-11-24:military.2",
// "/digest/week/2026-11-28:nuclear.1"), "i123" for one item on its own, or for a filter the expression typed. `items` are the items
// behind it (analyzable_items.id).
export const ReaderAction = z.strictObject({
  action: z.enum(READER_ACTIONS),
  target: z.string().min(1).max(200),
  headline: z.string().max(500),
  desk: z.string().max(100),
  items: z.array(z.number().int().positive()).max(2000),
});

// Several at once, because "download all" is one download of every marked one.
export const ReaderActionsBody = z.strictObject({
  client: z.enum(['web', 'tui']), // the site's pages, or the terminal reader
  actions: z.array(ReaderAction).min(1).max(200),
});

export type ReaderAction = z.infer<typeof ReaderAction>;
export type ReaderActionsBody = z.infer<typeof ReaderActionsBody>;

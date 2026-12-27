import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// What a signed-in person did with what they were reading. One row per action, never changed or deleted: clearing the list of marked
// ones removes nothing here. Only the action is kept, not what it might mean: that is for whatever reads the table to say (nothing
// reads it yet). The actions:
//   mark, unmark     marked a point or a storyline for the export, or took the mark away
//   copy, download   copied it, or wrote it as a file (one row for each marked one when all are copied or written at once)
//   card             asked for its image (the terminal)
//   minutes          appended it to the minutes file (the terminal)
//   read, unread     said an item was read, or took that back (the terminal)
//   filter           read and hid every item whose title matched an expression (the terminal): `target` is the expression
//   open             opened a source in the browser
//   view, expand     opened an item's own page (the terminal), or unfolded a point's notes or its other sources (the pages)
// The person is kept by the email the API knows them by: with the login off in development the one person has no row in auth_user.
export const readerActions = pgTable(
  'reader_actions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    person: text('person').notNull(),
    action: text('action').notNull(),
    client: text('client').notNull(), // where it was done: the site's pages, or the terminal reader
    // What it was done to, as the pages name it: a daily point ("day:2026-11-24:military.2"), a weekly storyline
    // ("/digest/week/2026-11-28:nuclear.1"), or one item on its own ("i123"). For a filter, the expression typed.
    target: text('target').notNull(),
    headline: text('headline').notNull(), // as it read at that moment: a report made again can give the same target another text
    desk: text('desk').notNull().default(''), // the desk it was under ("Military"); '' when it had none
    // analyzable_items.id of the items behind it at that moment. Not a foreign key (an array cannot be one): an item deleted later stays listed.
    itemIds: bigint('item_ids', { mode: 'number' })
      .array()
      .notNull()
      .default(sql`'{}'::bigint[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('reader_actions_target_idx').on(t.target),
    check(
      'reader_actions_action',
      sql`${t.action} IN ('mark', 'unmark', 'copy', 'download', 'card', 'minutes', 'read', 'unread', 'filter', 'open', 'view', 'expand')`,
    ),
    check('reader_actions_client', sql`${t.client} IN ('web', 'tui')`),
  ],
);

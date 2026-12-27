// What the readers did with what they read (the table reader_actions): only written here. Nothing reads it yet.
import { client as sql } from '../../store/db';
import type { ReaderActionsBody } from './schemas';

export interface ReaderActionsStore {
  /** Adds one row per action, all by `person` (the email the API knows them by). */
  record(person: string, body: ReaderActionsBody): Promise<void>;
}

// For tests that do not care.
export const noReaderActions: ReaderActionsStore = { record: async () => {} };

export const dbReaderActions: ReaderActionsStore = {
  async record(person, { client, actions }) {
    const rows = actions.map((a) => ({
      person,
      action: a.action,
      client,
      target: a.target,
      headline: a.headline,
      desk: a.desk,
      item_ids: a.items,
    }));
    await sql`INSERT INTO reader_actions ${sql(rows)}`;
  },
};

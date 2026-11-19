// The collector's side of the database. Everything the run needs from it is in the `Store` interface, so a run can be tested without one.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../store/db';
import { forumComments, newsArticles, type ForumCommentInsert, type NewsArticleInsert } from '../../store/schema';
import { chunk } from '../_shared/util';
import { save } from '../news/_shared/save';

export interface Store {
  // Store posts (one already stored is left alone, but gets any new tag). Returns how many were new.
  savePosts(rows: NewsArticleInsert[]): Promise<number>;
  // The row id of each of these posts of a forum that we hold, by the forum's post id.
  postIds(origin: string, externalIds: string[]): Promise<Map<string, number>>;
  // Store comments; one already stored is left alone. Returns how many were new.
  saveComments(rows: ForumCommentInsert[]): Promise<number>;
}

const BATCH = 500;

export const dbStore: Store = {
  savePosts: (rows) => save(rows),

  async postIds(origin, externalIds) {
    const ids = new Map<string, number>();
    for (const part of chunk([...new Set(externalIds)], BATCH)) {
      const rows = await db
        .select({ id: newsArticles.id, externalId: newsArticles.externalId })
        .from(newsArticles)
        .where(and(eq(newsArticles.origin, origin), inArray(newsArticles.externalId, part)));
      for (const r of rows) ids.set(r.externalId, r.id);
    }
    return ids;
  },

  async saveComments(rows) {
    let inserted = 0;
    for (const batch of chunk(rows, BATCH)) {
      const result = await db
        .insert(forumComments)
        .values(batch)
        .onConflictDoNothing({ target: forumComments.externalId })
        .returning({ isNew: sql<boolean>`true` });
      inserted += result.length;
    }
    return inserted;
  },
};

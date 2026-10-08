// Test helpers for the analysis queue. Integration tests only (local test database).
import { client as sql } from '../store/db';

// Insert n news articles and a row in analyzable_items for each, in the given state. Returns the analyzable_items ids, oldest first.
export async function seedQueue(n: number, state = 'pending_1', title = 'PLA vessels reported near Kinmen'): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a] = await sql<{ id: number }[]>`
      INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
      VALUES (${`q${Date.now()}-${Math.random()}`}, 'rss:test', ${`${title} ${i}`}, 'Details of the report.', now(), now(), 'kept')
      RETURNING id::int`;
    const [q] = await sql<{ id: number }[]>`
      INSERT INTO analyzable_items (kind, news_article_id, state, enqueued_at)
      VALUES ('news_article', ${a!.id}, ${state}, now() + make_interval(secs => ${i}))
      RETURNING id::int`;
    ids.push(q!.id);
  }
  return ids;
}

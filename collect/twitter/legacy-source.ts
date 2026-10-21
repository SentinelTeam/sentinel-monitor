// The old worker's database, READ ONLY: every query runs inside BEGIN READ ONLY with a statement timeout, and nothing here
// can write. The connection is the old cluster's pooler (PgBouncer, port 25061): no prepared statements, no startup options.
import postgres from 'postgres';
import type { LegacySource, LegacyTweet } from './legacy';

export function legacyPostgres(url: string): LegacySource & { close(): Promise<void>; host: string; database: string } {
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 30, idle_timeout: 20, onnotice: () => {} });
  const readOnly = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    sql.begin('read only', async (tx) => {
      await tx`SET LOCAL statement_timeout = '30s'`;
      return fn(tx);
    }) as Promise<T>;
  const parsed = new URL(url);

  return {
    host: parsed.hostname,
    database: parsed.pathname.replace(/^\//, ''),
    close: () => sql.end(),

    // The ids are in time order but with big gaps (about 100 burned per stored tweet), so a count of ids says nothing:
    // binary search on the primary key for the first row created at or after `from`, then back off 500,000 ids.
    async findStartId(from) {
      const target = from.toISOString().replace('T', ' ').slice(0, 19);
      const [top] = await readOnly((tx) => tx`SELECT id FROM tweets0x001 ORDER BY id DESC LIMIT 1`);
      let lo = 1;
      let hi = Number(top!.id);
      for (let i = 0; i < 60 && hi - lo > 2000; i++) {
        const mid = Math.floor((lo + hi) / 2);
        const [row] = await readOnly(
          (tx) => tx`SELECT created_at::text AS c FROM tweets0x001 WHERE id >= ${mid} ORDER BY id LIMIT 1`,
        );
        if (!row || (row.c as string) >= target) hi = mid;
        else lo = mid;
      }
      return Math.max(0, lo - 500_000);
    },

    async page(afterId, limit) {
      const rows = await readOnly(
        (tx) =>
          tx`SELECT id, tweet_id, tweet_text, created_at::text AS created_at, username FROM tweets0x001 WHERE id > ${afterId} ORDER BY id LIMIT ${limit}`,
      );
      return rows.map((r): LegacyTweet => ({
        id: Number(r.id),
        tweetId: r.tweet_id as string,
        text: (r.tweet_text as string | null) ?? '',
        createdAt: r.created_at as string,
        username: (r.username as string | null) ?? '',
      }));
    },
  };
}

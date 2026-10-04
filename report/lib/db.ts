// Read-only access for the report pages. A small pool of its own: the cluster's connections are shared.
// Connects on first use, so `next build` works without a database.
import 'dotenv/config';
import postgres from 'postgres';

const g = globalThis as unknown as { reportSql?: ReturnType<typeof postgres> };

export function db(): ReturnType<typeof postgres> {
  if (g.reportSql) return g.reportSql;
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (see .env.example)');
  // Behind DigitalOcean's connection pooler (DB_POOLER=true) prepared statements can't be used.
  g.reportSql = postgres(process.env.DATABASE_URL, { max: 2, prepare: process.env.DB_POOLER !== 'true' });
  return g.reportSql;
}

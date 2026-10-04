// Read-only access for the report pages. A small pool of its own: the cluster's connections are shared.
import 'dotenv/config';
import postgres from 'postgres';

const g = globalThis as unknown as { reportSql?: ReturnType<typeof postgres> };
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (see .env.example)');

// Reused across hot reloads in development, so each edit doesn't open new connections.
export const sql = g.reportSql ?? postgres(process.env.DATABASE_URL, { max: 2 });
if (process.env.NODE_ENV !== 'production') g.reportSql = sql;

// The database client. Import `db` anywhere you need to read or write.
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
// Tests may only ever touch a database on this machine, whatever .env says.
if (process.env.VITEST && !/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  throw new Error(`Refusing to connect to a non-local database during tests: ${url.replace(/:[^:@/]*@/, ':***@')}`);
}

// A small pool per process on purpose: there are 23 services, and a database allows only so many connections in all (deploy/README.md,
// "Database connections"). Raise DB_POOL_MAX for one service only when the database has room.
// Behind a connection pooler in transaction mode (PgBouncer, DigitalOcean's connection pools) prepared statements can't be used: set
// DB_POOLER=true there.
//
// Timeouts, because a connection can die without telling the client (the pooler or a firewall drops it) and then a query
// on it waits for ever: seen on 2026-10-09, when the article text service logged one failed query and never did anything
// again. An idle connection is closed after 20 s and any connection is replaced after 30 min, so a dead one is not reused;
// connecting gives up after 30 s.
export const client = postgres(url, {
  max: Number(process.env.DB_POOL_MAX ?? 5),
  prepare: process.env.DB_POOLER !== 'true',
  connect_timeout: 30,
  idle_timeout: 20,
  max_lifetime: 30 * 60,
});
export const db = drizzle(client, { schema });

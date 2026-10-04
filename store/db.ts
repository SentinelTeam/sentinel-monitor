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

// Small pool on purpose: the cluster allows ~22 connections in total, shared with the live tools
// in defaultdb (usul, twitter, 4chan). Raise DB_POOL_MAX only if the cluster's limit goes up.
// Behind DigitalOcean's connection pooler (PgBouncer, transaction mode) prepared statements
// can't be used: set DB_POOLER=true there.
export const client = postgres(url, {
  max: Number(process.env.DB_POOL_MAX ?? 5),
  prepare: process.env.DB_POOLER !== 'true',
});
export const db = drizzle(client, { schema });

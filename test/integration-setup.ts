// Before the integration tests: rebuild the local test database from the migrations in store/migrations,
// the same SQL files production runs. (The first migration also enables pgvector.)
// This uses Drizzle's migrator, not `drizzle-kit migrate`, because the migrator reports why a migration failed.
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { TEST_DATABASE_URL } from '../vitest.config';

export default async function setup() {
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(TEST_DATABASE_URL)) {
    throw new Error('TEST_DATABASE_URL must point at this machine (see deploy/test-db.yml)');
  }
  const sql = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await sql`SELECT 1`;
  } catch {
    await sql.end();
    throw new Error('Test database not reachable. Start it with: pnpm test:db');
  }
  try {
    await sql.unsafe(
      'DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;',
    );
    await migrate(drizzle(sql), { migrationsFolder: fileURLToPath(new URL('../store/migrations', import.meta.url)) });
  } finally {
    await sql.end();
  }
}

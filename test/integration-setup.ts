// Before the integration tests: rebuild the local test database from the migrations in store/migrations, the same SQL files and the
// same code (store/migrate.ts) that `pnpm db:migrate` runs. (The first migration also enables pgvector.)
import postgres from 'postgres';
import { applyMigrations } from '../store/migrate';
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
  } finally {
    await sql.end();
  }
  await applyMigrations(TEST_DATABASE_URL);
}

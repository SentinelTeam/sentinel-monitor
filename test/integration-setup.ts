// Before the integration tests: rebuild the local test database from the current schema.
// The schema comes from `drizzle-kit export` (store/schema → SQL), so tests always run against the code.
import { execSync } from 'node:child_process';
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
  const schemaSql = execSync('pnpm -s exec drizzle-kit export --sql', {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    encoding: 'utf8',
  });
  await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await sql.unsafe('CREATE EXTENSION IF NOT EXISTS vector;');
  await sql.unsafe(schemaSql);
  await sql.end();
}

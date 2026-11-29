// Applies the migrations of store/migrations/ that a database has not seen yet, in order, and records each in drizzle.__drizzle_migrations.
// `pnpm db:migrate` (store/migrate-cli.ts) and the setup of the integration tests (test/integration-setup.ts) both call this, so the tests
// run the code people run. It uses Drizzle's migrator and not `drizzle-kit migrate`: that command prints nothing when a migration fails.
// All the new migrations go in one transaction: if one fails, none of them is applied.
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const MIGRATIONS = fileURLToPath(new URL('./migrations', import.meta.url));

// How many migrations the database has recorded; 0 when it has never been migrated.
async function recorded(sql: postgres.Sql): Promise<number> {
  const [table] = await sql<
    { name: string | null }[]
  >`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS name`;
  if (!table?.name) return 0;
  const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
  return row?.n ?? 0;
}

export async function applyMigrations(url: string): Promise<{ applied: number; total: number }> {
  // One connection, and no prepared statements, so it also works where they are not allowed (a connection pool in transaction mode).
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 30, onnotice: () => {} });
  try {
    const before = await recorded(sql);
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS });
    const total = await recorded(sql);
    return { applied: total - before, total };
  } finally {
    await sql.end();
  }
}

// What went wrong, in one or two lines. Drizzle wraps the database's error: the reason is in `cause`.
export function migrationError(e: unknown): string {
  const parts: string[] = [];
  for (let err: unknown = e; err instanceof Error && parts.length < 3; err = err.cause) {
    const text = err.message.length > 400 ? `${err.message.slice(0, 400)}…` : err.message;
    if (!parts.includes(text)) parts.push(text);
  }
  const reason = parts.length ? parts.reverse().join('\n  in: ') : String(e);
  const hint = /permission denied to create extension/.test(reason)
    ? '\nThis role may not create the extension. Have an administrator of the database run it once (CREATE EXTENSION vector;), then run this again.'
    : '';
  return `${reason}${hint}`;
}

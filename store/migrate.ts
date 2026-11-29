// Applies the migrations of store/migrations/ that a database has not seen yet, in order, and records each in drizzle.__drizzle_migrations.
// `pnpm db:migrate` (store/migrate-cli.ts) and the setup of the integration tests (test/integration-setup.ts) both call this, so the tests
// run the code people run. It uses Drizzle's migrator and not `drizzle-kit migrate`: that command prints nothing when a migration fails.
// All the new migrations go in one transaction: if one fails, none of them is applied.
//
// How it knows what is waiting. Two lists are compared:
//   - the repo's: store/migrations/meta/_journal.json has one entry per migration file, with its name and the time it was generated;
//   - the database's: drizzle.__drizzle_migrations has one row per migration applied, with that same time.
// A migration is waiting when its time is later than the latest one the database has. A database with no such table has all of them waiting.
// This is the rule Drizzle's migrator applies; waitingMigrations() only reads, to say it before anything is changed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const MIGRATIONS = fileURLToPath(new URL('./migrations', import.meta.url));

// One connection, and no prepared statements, so it also works where they are not allowed (a connection pool in transaction mode).
const connect = (url: string) => postgres(url, { max: 1, prepare: false, connect_timeout: 30, onnotice: () => {} });

// What the database has recorded: how many migrations, and the time of the latest. Nothing when it has never been migrated.
async function recorded(sql: postgres.Sql): Promise<{ count: number; latest: number | null }> {
  const [table] = await sql<
    { name: string | null }[]
  >`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS name`;
  if (!table?.name) return { count: 0, latest: null };
  const [row] = await sql<{ n: number; latest: string | null }[]>`
    SELECT count(*)::int AS n, max(created_at)::text AS latest FROM drizzle.__drizzle_migrations`;
  return { count: row?.n ?? 0, latest: row?.latest == null ? null : Number(row.latest) };
}

export interface JournalEntry {
  tag: string; // the file's name without .sql: 0033_news_text_error
  when: number; // the time it was generated, in milliseconds
}

// The repo's list, in order.
export function journal(): JournalEntry[] {
  const file = JSON.parse(readFileSync(`${MIGRATIONS}/meta/_journal.json`, 'utf8')) as { entries: JournalEntry[] };
  return file.entries.map(({ tag, when }) => ({ tag, when })).sort((a, b) => a.when - b.when);
}

// The names of the migrations later than the latest one applied (`latest` null: none was applied, so all of them).
export function waitingAfter(entries: JournalEntry[], latest: number | null): string[] {
  return entries.filter((e) => latest === null || e.when > latest).map((e) => e.tag);
}

// What a database is missing. It only reads.
export async function waitingMigrations(url: string): Promise<{ waiting: string[]; applied: number }> {
  const sql = connect(url);
  try {
    const { count, latest } = await recorded(sql);
    return { waiting: waitingAfter(journal(), latest), applied: count };
  } finally {
    await sql.end();
  }
}

export async function applyMigrations(url: string): Promise<{ applied: number; total: number }> {
  const sql = connect(url);
  try {
    const before = (await recorded(sql)).count;
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS });
    const total = (await recorded(sql)).count;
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

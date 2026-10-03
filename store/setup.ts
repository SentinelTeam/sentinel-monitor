// One-time database setup that drizzle-kit doesn't do: enable pgvector.
// Run before the first `pnpm db:push`: `pnpm db:setup`.
import 'dotenv/config';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');

const sql = postgres(url, { max: 1 });
try {
  await sql`CREATE EXTENSION IF NOT EXISTS vector`;
  const [row] = await sql`SELECT extversion FROM pg_extension WHERE extname = 'vector'`;
  console.log(`pgvector ${row?.extversion} enabled`);
} finally {
  await sql.end();
}

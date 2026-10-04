// Helpers for integration tests. Only ever used against the local test database (see store/db.ts guard).
import { client } from '../store/db';

// Empty every table, so each test starts from nothing.
export async function resetData(): Promise<void> {
  const tables = await client<{ t: string }[]>`
    SELECT quote_ident(tablename) AS t FROM pg_tables WHERE schemaname = 'public'`;
  if (tables.length) await client.unsafe(`TRUNCATE ${tables.map((r) => r.t).join(', ')} RESTART IDENTITY CASCADE`);
}

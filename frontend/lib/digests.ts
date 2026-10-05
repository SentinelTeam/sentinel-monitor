import { DigestContent } from '../digest/schema';
import { db } from './db';

export async function latestDigestDate(): Promise<string | null> {
  const sql = db();
  const [row] = await sql<{ date: string }[]>`SELECT date::text FROM digests ORDER BY date DESC, id DESC LIMIT 1`;
  return row?.date ?? null;
}

// The most recent digest generated for that day, plus the neighbouring days that have one.
export async function digestFor(date: string) {
  const sql = db();
  const [row] = await sql<{ content: unknown }[]>`
    SELECT content FROM digests WHERE date = ${date}::date ORDER BY id DESC LIMIT 1`;
  if (!row) return null;
  const [nav] = await sql<{ prev: string | null; next: string | null }[]>`
    SELECT (SELECT max(date)::text FROM digests WHERE date < ${date}::date) AS prev,
           (SELECT min(date)::text FROM digests WHERE date > ${date}::date) AS next`;
  return { content: DigestContent.parse(row.content), prev: nav?.prev ?? null, next: nav?.next ?? null };
}

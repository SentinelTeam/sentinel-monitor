// Where the digests (the daily reports of items) come from: the digests table, written by analyze/steps/report.ts.
// A date can have several rows (a report made again for a past day); the newest is the one shown.
import { client as sql } from '../store/db';
import type { Digest, DigestSummary } from './contract';

export interface DigestStore {
  list(limit?: number): Promise<DigestSummary[]>;
  // `date` is YYYY-MM-DD, or "latest" for the newest date that has a report. Null when there is none.
  get(date: string): Promise<Digest | null>;
}

interface Row {
  id: number;
  date: string;
  created_at: string;
  content: Digest['report'];
}

const iso = (t: string) => new Date(t).toISOString();

const toDigest = (r: Row): Digest => ({ id: r.id, date: r.date, createdAt: iso(r.created_at), report: r.content });

export const toSummary = (d: Digest): DigestSummary => ({
  id: d.id,
  date: d.date,
  createdAt: d.createdAt,
  items: d.report.counts.items,
  points: d.report.counts.points,
  sections: d.report.counts.sections,
  summary: d.report.summary,
});

export const dbDigests: DigestStore = {
  async list(limit = 60) {
    const rows = await sql<Row[]>`
      SELECT DISTINCT ON (date) id::int, date::text, created_at::text, content
      FROM digests ORDER BY date DESC, id DESC LIMIT ${limit}`;
    return rows.map(toDigest).map(toSummary);
  },
  async get(date) {
    const [row] =
      date === 'latest'
        ? await sql<
            Row[]
          >`SELECT id::int, date::text, created_at::text, content FROM digests ORDER BY date DESC, id DESC LIMIT 1`
        : await sql<
            Row[]
          >`SELECT id::int, date::text, created_at::text, content FROM digests WHERE date = ${date}::date ORDER BY id DESC LIMIT 1`;
    return row ? toDigest(row) : null;
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noDigests: DigestStore = { list: async () => [], get: async () => null };

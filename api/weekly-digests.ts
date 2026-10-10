// Where the weekly digests come from: the weekly_digests table, written by analyze/steps/weekly.ts.
// A week can have several rows (made again); the newest is the one shown. Each storyline refers to daily points, so the
// response also says what those points are (their day and headline), read from the daily digests the week was built from.
import { client as sql } from '../store/db';
import { ReportContent } from '../analyze/steps/report-schema';
import type { WeeklyDigest, WeeklyDigestSummary } from './contract';

export interface WeeklyDigestStore {
  list(limit?: number): Promise<WeeklyDigestSummary[]>;
  // `date` is YYYY-MM-DD (the date of the week's last daily report), or "latest". Null when there is none.
  get(date: string): Promise<WeeklyDigest | null>;
}

interface Row {
  id: number;
  week_end: string;
  created_at: string;
  content: WeeklyDigest['report'];
}

const iso = (t: string) => new Date(t).toISOString();

export const toWeeklySummary = (d: Pick<WeeklyDigest, 'id' | 'weekEnd' | 'createdAt' | 'report'>): WeeklyDigestSummary => ({
  id: d.id,
  weekEnd: d.weekEnd,
  createdAt: d.createdAt,
  days: d.report.counts.days,
  points: d.report.counts.points,
  storylines: d.report.counts.storylines,
  sections: d.report.counts.sections,
  summary: d.report.summary,
});

// "<digestId>/<pointId>" → its day and headline, from the daily digests the week refers to.
async function pointInfo(report: WeeklyDigest['report']): Promise<WeeklyDigest['points']> {
  const ids = report.days.map((d) => d.digestId);
  const rows = await sql<{ id: number; date: string; content: unknown }[]>`SELECT id::int, date::text, content FROM digests WHERE id = ANY(${ids}::bigint[])`;
  const out: WeeklyDigest['points'] = {};
  for (const row of rows) {
    const parsed = ReportContent.safeParse(row.content);
    if (!parsed.success) continue;
    for (const s of parsed.data.sections) for (const p of s.points) out[`${row.id}/${p.id}`] = { date: row.date, headline: p.headline };
  }
  return out;
}

export const dbWeeklyDigests: WeeklyDigestStore = {
  async list(limit = 60) {
    const rows = await sql<Row[]>`
      SELECT DISTINCT ON (week_end) id::int, week_end::text, created_at::text, content
      FROM weekly_digests ORDER BY week_end DESC, id DESC LIMIT ${limit}`;
    return rows.map((r) => toWeeklySummary({ id: r.id, weekEnd: r.week_end, createdAt: iso(r.created_at), report: r.content }));
  },
  async get(date) {
    const [row] =
      date === 'latest'
        ? await sql<Row[]>`SELECT id::int, week_end::text, created_at::text, content FROM weekly_digests ORDER BY week_end DESC, id DESC LIMIT 1`
        : await sql<Row[]>`SELECT id::int, week_end::text, created_at::text, content FROM weekly_digests WHERE week_end = ${date}::date ORDER BY id DESC LIMIT 1`;
    if (!row) return null;
    return { id: row.id, weekEnd: row.week_end, createdAt: iso(row.created_at), report: row.content, points: await pointInfo(row.content) };
  },
};

export const noWeeklyDigests: WeeklyDigestStore = { list: async () => [], get: async () => null };

// Where the weekly digests come from: the weekly_digests table, written by analyze/steps/weekly.ts.
// A week can have several rows (made again); the newest is the one shown. Each storyline refers to daily points, so the
// response also says what those points are (their day and headline), read from the daily digests the week was built from.
import { client as sql } from '../../store/db';
import { topicFilter } from '../../store/weekly-topic';
import { ReportContent } from '../../analyze/steps/report-schema';
import { factsOf, type DailyItem } from '../../analyze/steps/weekly';
import type { WeeklyDigest, WeeklyDigestSummary } from './schemas';

export interface WeeklyDigestStore {
  // `topic`: a weekly about one topic ("ai"); without it, the general weekly only. A topic weekly is never returned as a general one.
  list(topic?: string, limit?: number): Promise<WeeklyDigestSummary[]>;
  // `date` is YYYY-MM-DD (the date of the week's last daily report), or "latest". Null when there is none.
  get(date: string, topic?: string): Promise<WeeklyDigest | null>;
}

interface Row {
  id: number;
  week_end: string;
  created_at: string;
  content: WeeklyDigest['report'];
}

const iso = (t: string) => new Date(t).toISOString();

export const toWeeklySummary = (
  d: Pick<WeeklyDigest, 'id' | 'weekEnd' | 'createdAt' | 'report'>,
): WeeklyDigestSummary => ({
  id: d.id,
  weekEnd: d.weekEnd,
  createdAt: d.createdAt,
  days: d.report.counts.days,
  points: d.report.counts.points,
  storylines: d.report.counts.storylines,
  sections: d.report.counts.sections,
  summary: d.report.summary,
});

// The kinds of the distinct items behind a daily point. Only the five counts: the contract is strict.
export function pointSources(items: DailyItem[]): {
  news: number;
  tweets: number;
  reddit: number;
  chan: number;
  forums: number;
} {
  const { news, tweets, reddit, chan, forums } = factsOf([{ items }]).sources;
  return { news, tweets, reddit, chan, forums };
}

// What the daily digests a week was built from say: each daily point's day and headline, and the items behind it.
// Keyed "<digestId>/<pointId>".
async function readDailies(
  report: WeeklyDigest['report'],
): Promise<{ points: WeeklyDigest['points']; items: Map<string, DailyItem[]> }> {
  const ids = report.days.map((d) => d.digestId);
  const rows = await sql<
    { id: number; date: string; content: unknown }[]
  >`SELECT id::int, date::text, content FROM digests WHERE id = ANY(${ids}::bigint[])`;
  const points: WeeklyDigest['points'] = {};
  const items = new Map<string, DailyItem[]>();
  for (const row of rows) {
    const parsed = ReportContent.safeParse(row.content);
    if (!parsed.success) continue;
    for (const s of parsed.data.sections)
      for (const p of s.points) {
        const key = `${row.id}/${p.id}`;
        const behind = p.items.flatMap((id) => {
          const it = parsed.data.items[id];
          return it
            ? [
                {
                  key: `${row.id}/${id}`,
                  kind: it.kind,
                  source: it.source,
                  importance: it.importance,
                  scopes: it.scopes,
                },
              ]
            : [];
        });
        items.set(key, behind);
        const links = p.items.flatMap((id) => {
          const it = parsed.data.items[id];
          return it
            ? [
                {
                  key: `${row.id}/${id}`,
                  kind: it.kind,
                  source: it.source,
                  title: it.title || it.summary.slice(0, 120),
                  url: it.url,
                  discussionUrl: it.discussionUrl ?? null,
                  urlFoundBy: it.urlFoundBy,
                  publishedAt: it.publishedAt,
                  importance: it.importance,
                },
              ]
            : [];
        });
        points[key] = {
          date: row.date,
          headline: p.headline,
          sources: pointSources(behind),
          items: links.sort((a, b) => b.importance - a.importance),
        };
      }
  }
  return { points, items };
}

// A weekly made before severity, regions and sources were computed (the first one ever) gets them here, from the same items,
// and its storylines are put in order of severity. Nothing is written back. A weekly that has them is returned as it is.
export function withFacts(report: WeeklyDigest['report'], items: Map<string, DailyItem[]>): WeeklyDigest['report'] {
  return {
    ...report,
    sections: report.sections.map((s) => {
      if (s.storylines.every((l) => l.severity !== undefined || l.sources !== undefined)) return s;
      const enriched = s.storylines.map((l) => {
        const f = factsOf(l.points.map((p) => ({ items: items.get(`${p.digestId}/${p.pointId}`) ?? [] })));
        return { ...l, ...(f.severity ? { severity: f.severity } : {}), regions: f.regions, sources: f.sources };
      });
      return {
        ...s,
        storylines: enriched.sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0) || b.points.length - a.points.length),
      };
    }),
  };
}

export const dbWeeklyDigests: WeeklyDigestStore = {
  async list(topic, limit = 60) {
    const rows = await sql<Row[]>`
      SELECT DISTINCT ON (week_end) id::int, week_end::text, created_at::text, content
      FROM weekly_digests WHERE true ${(await topicFilter(topic)).where} ORDER BY week_end DESC, id DESC LIMIT ${limit}`;
    return rows.map((r) =>
      toWeeklySummary({ id: r.id, weekEnd: r.week_end, createdAt: iso(r.created_at), report: r.content }),
    );
  },
  async get(date, topic) {
    const [row] =
      date === 'latest'
        ? await sql<
            Row[]
          >`SELECT id::int, week_end::text, created_at::text, content FROM weekly_digests WHERE true ${(await topicFilter(topic)).where} ORDER BY week_end DESC, id DESC LIMIT 1`
        : await sql<
            Row[]
          >`SELECT id::int, week_end::text, created_at::text, content FROM weekly_digests WHERE week_end = ${date}::date ${(await topicFilter(topic)).where} ORDER BY id DESC LIMIT 1`;
    if (!row) return null;
    const { points, items } = await readDailies(row.content);
    return {
      id: row.id,
      weekEnd: row.week_end,
      createdAt: iso(row.created_at),
      report: withFacts(row.content, items),
      points,
    };
  },
};

export const noWeeklyDigests: WeeklyDigestStore = { list: async () => [], get: async () => null };

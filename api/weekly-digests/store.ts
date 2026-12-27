// Where the weekly digests come from: the weekly_digests table, written by analyze/steps/weekly.ts.
// A week can have several rows (made again); the newest is the one shown. Each storyline refers to daily points, so the
// response also says what those points are (their day and headline), read from the daily digests the week was built from.
//
// Reading is costly: a weekly and its seven daily reports are several MB of JSON to fetch (21 s from a far database, measured). A
// stored report is never changed, only made again as a new row, so a built answer is remembered in this process (lib/remember.ts)
// under the row's id and creation time, and each request only asks the database which row is the current one.
import { client as sql } from '../../store/db';
import { topicFilter } from '../../store/weekly-topic';
import { NOVELTY } from '../../analyze/config';
import { ReportContent } from '../../analyze/steps/report-schema';
import { factsOf, type DailyItem } from '../../analyze/steps/weekly';
import { hnThreads, lackThread } from '../lib/hn-threads';
import { remember } from '../lib/remember';
import { sourceGroupKey } from '../lib/source-group';
import { tagLabel } from '../lib/tags';
import { storylineItems } from './by-source';
import { deskBlocks } from './clusters';
import type { WeeklyDigest, WeeklyDigestSummary, WeeklySourceItems } from './schemas';

export interface WeeklyDigestStore {
  // `topic`: a weekly about one topic ("ai"); without it, the general weekly only. A topic weekly is never returned as a general one.
  list(topic?: string, limit?: number): Promise<WeeklyDigestSummary[]>;
  // `date` is YYYY-MM-DD (the date of the week's last daily report), or "latest". Null when there is none.
  // `clusters`: also the blocks of similar storylines of each desk (clusters.ts). Only on request, because they take a second read of
  // the database that the weekly page has no use for.
  get(date: string, topic?: string, clusters?: boolean): Promise<WeeklyDigest | null>;
  // The items of one source in that weekly (`source` is a group: api/lib/source-group.ts), most important first. Null when there
  // is no such weekly; no items when the weekly has none of that source.
  items(date: string, source: string, topic?: string): Promise<WeeklySourceItems | null>;
}

// What the daily report knows of an item and the weekly's answer leaves out, by the item's key ("<digestId>/<item key>").
type Details = Map<string, { summary: string; reason?: string; scopes: string[] }>;
interface Built {
  key: string; // names this version of the weekly: what the blocks are remembered under
  weekly: WeeklyDigest;
  items: Map<string, DailyItem[]>; // the items behind each daily point: what the blocks are made from
  details: Details;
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

// The kinds of the distinct items behind a daily point. Only the five counts: the schema is strict.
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
): Promise<{ points: WeeklyDigest['points']; items: Map<string, DailyItem[]>; details: Details }> {
  const ids = report.days.map((d) => d.digestId);
  const rows = await sql<
    { id: number; date: string; content: unknown }[]
  >`SELECT id::int, date::text, content FROM digests WHERE id = ANY(${ids}::bigint[])`;
  // Daily reports stored before Hacker News items had a link to their discussion get it here (lib/hn-threads.ts): one query for the week.
  const threads = await hnThreads(
    rows.flatMap((row) => {
      const parsed = ReportContent.safeParse(row.content);
      return parsed.success ? lackThread(parsed.data.items) : [];
    }),
  );
  const points: WeeklyDigest['points'] = {};
  const items = new Map<string, DailyItem[]>();
  const details: Details = new Map();
  for (const row of rows) {
    const parsed = ReportContent.safeParse(row.content);
    if (!parsed.success) continue;
    for (const [id, it] of Object.entries(parsed.data.items))
      details.set(`${row.id}/${id}`, { summary: it.summary, reason: it.reason, scopes: it.scopes });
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
                  discussionUrl: it.discussionUrl ?? (it.url !== threads.get(id) ? threads.get(id) : undefined) ?? null,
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
          ...(p.betterSource && { betterSource: p.betterSource }),
          sources: pointSources(behind),
          items: links.sort((a, b) => b.importance - a.importance),
        };
      }
  }
  return { points, items, details };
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

// The blocks of similar storylines of each desk (clusters.ts), by the desk's key. A storyline's vector is the mean of the vectors of
// the items behind it, taken in the database: one row per storyline comes back, not one per item. Desks without blocks are left out.
export async function readClusters(
  report: WeeklyDigest['report'],
  items: Map<string, DailyItem[]>,
): Promise<Record<string, string[][]>> {
  const lineOf: string[] = [];
  const itemOf: string[] = [];
  for (const s of report.sections)
    for (const l of s.storylines) {
      const behind = new Set(
        l.points.flatMap((p) => (items.get(`${p.digestId}/${p.pointId}`) ?? []).map((i) => i.key.split('/')[1]!)),
      );
      for (const id of behind) {
        lineOf.push(l.id);
        itemOf.push(id);
      }
    }
  if (!lineOf.length) return {};
  const rows = await sql<{ line: string; vector: string }[]>`
    SELECT s.line, avg(e.embedding)::text AS vector
    FROM unnest(${lineOf}::text[], ${itemOf}::bigint[]) AS s(line, item_id)
    JOIN item_embeddings e ON e.item_id = s.item_id AND e.model = ${NOVELTY.model} AND e.pool = 'kept'
    GROUP BY s.line`;
  const vectors = new Map(
    rows.map((r) => {
      const v = JSON.parse(r.vector) as number[];
      const length = Math.hypot(...v) || 1; // unit length again, as the items' own vectors are
      return [r.line, v.map((x) => x / length)] as const;
    }),
  );
  const clusters: Record<string, string[][]> = {};
  for (const s of report.sections) {
    const blocks = deskBlocks(s.storylines, vectors);
    if (blocks.length) clusters[s.desk] = blocks;
  }
  return clusters;
}

// Four weeklies: the newest general and AI ones, and two older ones somebody is reading. Each is a few MB of memory.
const builtWeekly = remember<Built>(4);
const builtList = remember<WeeklyDigestSummary[]>(4);
const builtClusters = remember<Record<string, string[][]>>(4);

export const dbWeeklyDigests: WeeklyDigestStore = {
  async list(topic, limit = 60) {
    const filter = await topicFilter(topic); // kept in its object: a query fragment that is awaited is run
    // What the list depends on: it changes only when a weekly is made.
    const [v] = await sql<{ n: number; newest: string | null }[]>`
      SELECT count(*)::int AS n, max(created_at)::text AS newest FROM weekly_digests WHERE true ${filter.where}`;
    return builtList(`${topic ?? ''}|${limit}|${v!.n}|${v!.newest}`, async () => {
      // Only the counts and the summary are pulled out of the report in SQL: a whole report is hundreds of KB, and the list has up to 60.
      const rows = await sql<
        (Omit<WeeklyDigestSummary, 'createdAt' | 'weekEnd'> & { week_end: string; created_at: string })[]
      >`
        SELECT DISTINCT ON (week_end) id::int, week_end::text, created_at::text,
          (content #>> '{counts,days}')::int AS days,
          (content #>> '{counts,points}')::int AS points,
          (content #>> '{counts,storylines}')::int AS storylines,
          (content #>> '{counts,sections}')::int AS sections,
          content ->> 'summary' AS summary
        FROM weekly_digests WHERE true ${filter.where} ORDER BY week_end DESC, id DESC LIMIT ${limit}`;
      return rows.map(({ week_end, created_at, ...r }) => ({ ...r, weekEnd: week_end, createdAt: iso(created_at) }));
    });
  },
  async get(date, topic, clusters = false) {
    const b = await built(date, topic);
    if (!b || !clusters) return b?.weekly ?? null;
    // The blocks are a help for reading, not part of the report: when they cannot be made the weekly is answered without them.
    const blocks = await builtClusters(b.key, () => readClusters(b.weekly.report, b.items)).catch((e: unknown) => {
      console.warn(`weekly digest ${b.weekly.id}: no clusters: ${e instanceof Error ? e.message : String(e)}`);
      return {};
    });
    return Object.keys(blocks).length ? { ...b.weekly, clusters: blocks } : b.weekly;
  },
  async items(date, source, topic) {
    const b = await built(date, topic);
    if (!b) return null;
    const items = storylineItems({ sections: b.weekly.report.sections, points: b.weekly.points })
      .filter((x) => sourceGroupKey(x.item.source) === source)
      .map(({ item: { urlFoundBy: _found, ...item }, storyline }) => {
        const d = b.details.get(item.key);
        return {
          ...item,
          summary: d?.summary ?? '',
          ...(d?.reason ? { reason: d.reason } : {}),
          scopes: d?.scopes ?? [],
          storyline,
        };
      })
      .sort((x, y) => y.importance - x.importance || Date.parse(y.publishedAt) - Date.parse(x.publishedAt));
    const scopes = [...new Set(items.flatMap((i) => i.scopes))];
    return {
      weekEnd: b.weekly.weekEnd,
      source,
      items,
      scopeLabels: Object.fromEntries(scopes.map((sc) => [sc, tagLabel(sc)])),
    };
  },
};

// The weekly of a week with what its daily reports say, built once and remembered (see the top of the file).
async function built(date: string, topic?: string): Promise<Built | null> {
  // Which row is the current one: asked every time, and cheap (no report is read).
  const [current] =
    date === 'latest'
      ? await sql<
          { id: number; created_at: string }[]
        >`SELECT id::int, created_at::text FROM weekly_digests WHERE true ${(await topicFilter(topic)).where} ORDER BY week_end DESC, id DESC LIMIT 1`
      : await sql<
          { id: number; created_at: string }[]
        >`SELECT id::int, created_at::text FROM weekly_digests WHERE week_end = ${date}::date ${(await topicFilter(topic)).where} ORDER BY id DESC LIMIT 1`;
  if (!current) return null;
  const key = `${current.id}|${current.created_at}`;
  return builtWeekly(key, async () => {
    const [row] = await sql<
      Row[]
    >`SELECT id::int, week_end::text, created_at::text, content FROM weekly_digests WHERE id = ${current.id}`;
    if (!row) throw new Error(`weekly digest ${current.id} is gone`);
    const { points, items, details } = await readDailies(row.content);
    return {
      key,
      weekly: {
        id: row.id,
        weekEnd: row.week_end,
        createdAt: iso(row.created_at),
        report: withFacts(row.content, items),
        points,
      },
      items,
      details,
    };
  });
}

export const noWeeklyDigests: WeeklyDigestStore = {
  list: async () => [],
  get: async () => null,
  items: async () => null,
};

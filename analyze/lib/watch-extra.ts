// More for the watcher (analyze/lib/watch.ts), OFF unless WATCH_EXTRA=on in .env:
//   1. each source on its own, so that `rss` storing does not hide a dead `gdelt` or `chan` (the old check lumps all news in one);
//   2. the reports: the daily one, the weekly one and the weekly topics exist when they should.
// Why: the digest of 2026-10-28 came 2 hours late and the 4chan collector has no check at all; nothing said so.
// The limits below are FIRST GUESSES from each collector's rhythm, not measured on the real database. Look at the first
// day of messages and move them. WATCH_EXTRA_SKIP=chan,hn leaves out the checks named (sources: see SOURCES; reports: daily, weekly).
import { client as sql } from '../../store/db';
import { PIPELINE } from '../config';
import { ageText } from './collect-health';
import type { Problem } from './watch';

export const extraOn = (env: NodeJS.ProcessEnv = process.env) => env.WATCH_EXTRA === 'on';
export const skipped = (env: NodeJS.ProcessEnv = process.env) =>
  new Set(
    (env.WATCH_EXTRA_SKIP ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

// How long without a new row is too long for each source. Generous on purpose: a warning that is always on gets ignored.
// Not here, because their rows are rare by nature and "no new row" would be on all the time: anthropic (a few posts a month) and
// swpc (alerts only when the sun does something). Checking them takes a heartbeat from the collector, which there is not.
export const SOURCES = [
  { name: 'chan', maxMinutes: 120 }, // seven boards, live threads followed every 2.5 minutes
  { name: 'gdelt', maxMinutes: 180 }, // a file every 15 minutes, but only articles over the casualty cut are kept
  { name: 'rss', maxMinutes: 120 }, // 53 feeds every 30 minutes, any origin that has no collector of its own
  { name: 'hn', maxMinutes: 360 }, // stories with 10+ points, polled every hour
  { name: 'arxiv', maxMinutes: 720 }, // papers are submitted all week, the listing is read every 30 minutes
  { name: 'wikinews', maxMinutes: 36 * 60 }, // one row per event, a few a day
  { name: 'gmw', maxMinutes: 36 * 60 }, // the front page of a daily paper, every 6 hours
] as const;
export type SourceName = (typeof SOURCES)[number]['name'];

// Origins that have a collector (and so a line above, or a reason to be left out) of their own; every other origin is `rss`.
export const OWN_ORIGINS = ['gdelt', 'hn', 'arxiv', 'wikinews', 'gmw', 'anthropic', 'swpc'] as const;

// How far back the news query looks (it reads the published_at index; news_articles has no index on collected_at).
export const NEWS_LOOKBACK = '3 days';

export type LastBySource = Record<SourceName, Date | null>;

// The newest collected_at of each source.
export async function lastBySource(): Promise<LastBySource> {
  const rows = await sql<{ source: string; last: string }[]>`
    SELECT CASE WHEN origin IN ${sql(OWN_ORIGINS as unknown as string[])} THEN origin ELSE 'rss' END AS source,
           max(collected_at)::text AS last
    FROM news_articles
    WHERE published_at > now() - ${NEWS_LOOKBACK}::interval
    GROUP BY 1`;
  const byName = new Map(rows.map((r) => [r.source, new Date(r.last)]));
  const [chan] = await sql<{ last: string | null }[]>`
    SELECT max(collected_at)::text AS last FROM chan_posts WHERE id > (SELECT max(id) - 3000 FROM chan_posts)`;
  const out = {} as LastBySource;
  for (const { name } of SOURCES) {
    out[name] = name === 'chan' ? (chan?.last ? new Date(chan.last) : null) : (byName.get(name) ?? null);
  }
  return out;
}

export function sourceProblems(last: LastBySource, now: Date, skip: ReadonlySet<string> = new Set()): Problem[] {
  const out: Problem[] = [];
  for (const { name, maxMinutes } of SOURCES) {
    if (skip.has(name)) continue;
    const at = last[name];
    const minutes = at ? (now.getTime() - at.getTime()) / 60_000 : null;
    if (minutes !== null && minutes <= maxMinutes) continue;
    out.push({
      key: `source:${name}`,
      fixed: `${name} is collecting again`,
      text:
        minutes === null
          ? `Source silent: ${name} has stored nothing in the last ${name === 'chan' ? '3000 rows' : NEWS_LOOKBACK} (expected within ${ageText(maxMinutes)})`
          : `Source stale: ${name} stored its last row ${ageText(minutes)} ago (expected within ${ageText(maxMinutes)})`,
    });
  }
  return out;
}

// ── the reports ─────────────────────────────────────────────────────────

const DAY = 86_400_000;

// The latest time a report was due by: the last slot (this hour UTC, on this weekday when given) that ended `graceMinutes` ago or
// earlier. A report made since that slot began is on time; none is a missing report.
export function lastDueSlot(now: Date, hourUtc: number, graceMinutes: number, weekday?: number): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc);
  for (let back = 0; back < 15; back++) {
    const slot = today - back * DAY;
    if (weekday !== undefined && new Date(slot).getUTCDay() !== weekday) continue;
    if (slot + graceMinutes * 60_000 <= now.getTime()) return new Date(slot);
  }
  throw new Error('no report slot in the last 15 days'); // cannot happen for a weekday 0 to 6
}

// How long after its slot a report may still come: the daily one waits up to reportMaxWaitMinutes for items, then writes.
export const DAILY_GRACE_MINUTES = Number(process.env.WATCH_DAILY_GRACE_MINUTES ?? PIPELINE.reportMaxWaitMinutes + 60);
export const WEEKLY_GRACE_MINUTES = Number(process.env.WATCH_WEEKLY_GRACE_MINUTES ?? 4 * 60);

export type ReportTimes = { daily: Date | null; weekly: Record<string, Date | null> }; // the newest created_at of each; weekly by topic ('' = general)

export async function lastReports(topics: string[]): Promise<ReportTimes> {
  const [d] = await sql<{ last: string | null }[]>`SELECT max(created_at)::text AS last FROM digests`;
  const weekly: Record<string, Date | null> = {};
  for (const topic of ['', ...topics]) {
    const [w] = await sql<{ last: string | null }[]>`
      SELECT max(created_at)::text AS last FROM weekly_digests WHERE topic IS NOT DISTINCT FROM ${topic === '' ? null : topic}`;
    weekly[topic] = w?.last ? new Date(w.last) : null;
  }
  return { daily: d?.last ? new Date(d.last) : null, weekly };
}

export function reportProblems(last: ReportTimes, now: Date, skip: ReadonlySet<string> = new Set()): Problem[] {
  const out: Problem[] = [];
  const when = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  if (!skip.has('daily')) {
    const slot = lastDueSlot(now, PIPELINE.reportHourUtc, DAILY_GRACE_MINUTES);
    if (!last.daily || last.daily < slot)
      out.push({
        key: 'report:daily',
        fixed: 'The daily report is made',
        text: `The daily report is missing: it runs after ${String(PIPELINE.reportHourUtc).padStart(2, '0')}:00 UTC and was due by ${when(new Date(slot.getTime() + DAILY_GRACE_MINUTES * 60_000))}; the last one was made ${last.daily ? when(last.daily) : 'never'}`,
      });
  }
  if (!skip.has('weekly')) {
    const slot = lastDueSlot(now, PIPELINE.weeklyHourUtc, WEEKLY_GRACE_MINUTES, PIPELINE.weeklyDayUtc);
    for (const [topic, at] of Object.entries(last.weekly)) {
      if (at && at >= slot) continue;
      const label = topic === '' ? 'weekly report' : `weekly report on ${topic}`;
      out.push({
        key: `report:weekly:${topic || 'general'}`,
        fixed: `The ${label} is made`,
        text: `The ${label} is missing: the slot began ${when(slot)} and the last one was made ${at ? when(at) : 'never'}`,
      });
    }
  }
  return out;
}

// One look at all of it. Throws when the database does; the caller turns that into a problem of its own (never silence).
export async function extraProblems(now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<Problem[]> {
  const skip = skipped(env);
  return [
    ...sourceProblems(await lastBySource(), now, skip),
    ...reportProblems(await lastReports(PIPELINE.weeklyTopics), now, skip),
  ];
}

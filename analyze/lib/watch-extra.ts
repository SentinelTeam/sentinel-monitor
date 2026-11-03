// More for the watcher (analyze/lib/watch.ts), OFF unless WATCH_EXTRA=on in .env:
//   1. each source on its own, so that `rss` storing does not hide a dead `gdelt` or `chan` (the old check lumps all news in one);
//   2. the reports: the daily one, the weekly one and the weekly topics exist when they should;
//   3. the optional workers, each only when its own switch is on in the watcher's environment (it shares .env with them): the filter in
//      shadow mode (FILTER_SHADOW), the novelty worker (NOVELTY) and the countries job (EARLY_SIGNALS).
// Why: the digest of 2026-10-28 came 2 hours late and the 4chan collector has no check at all; nothing said so.
// The limits below are FIRST GUESSES from each collector's rhythm, not measured on the real database. Look at the first
// day of messages and move them. WATCH_EXTRA_SKIP=chan,hn leaves out the checks named (sources: see SOURCES; reports: daily, weekly;
// workers: shadow, novelty, signals).
import { client as sql } from '../../store/db';
import { FILTER_SHADOW, NOVELTY, PIPELINE, SIGNALS } from '../config';
import { ageText } from './collect-health';
import { overBudget } from './spend';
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

// ── the optional workers ────────────────────────────────────────────────

export const WORKER_LIMITS = {
  shadowWaitingMin: 60, // a judged comment that has waited this long for a score is "waiting"
  shadowWaitingCount: 50, // this many waiting, and no score lately: the worker looks stopped
  shadowSilenceMin: 90, // ... where "lately" is this many minutes
  noveltyWaitingHours: 6, // a kept item without a vector for this long is "waiting"
  noveltyWaitingCount: 20,
  noveltySilenceMin: 360,
  signalsGraceMinutes: 150, // the countries job may finish this long after its hour (about 14 model calls)
  queryTimeoutMs: 20_000, // the queries below run under this, so a slow one is a problem of the watcher's and not a load on the database
};

export type WorkersOn = { shadow: boolean; novelty: boolean; signals: boolean };
export type WorkerFacts = {
  shadow: { waiting: number; newestScore: Date | null; scoredLastDay: number } | null; // null: the check is off
  novelty: { waiting: number; newestVector: Date | null } | null;
  signals: { lastRun: Date | null } | null;
};

// The switches as the workers read them: each worker is on in its own config (shadow also needs the endpoint and its key).
export const workersOn = (): WorkersOn => ({
  shadow: FILTER_SHADOW.enabled && !!FILTER_SHADOW.url && !!FILTER_SHADOW.key,
  novelty: NOVELTY.enabled,
  signals: SIGNALS.enabled,
});

const asDate = (x: string | null | undefined) => (x ? new Date(x) : null);

// The same selections the workers make (analyze/steps/filter-shadow.ts, novelty.ts), as counts that stop early.
export async function workerFacts(on: WorkersOn): Promise<WorkerFacts> {
  const out: WorkerFacts = { shadow: null, novelty: null, signals: null };
  await sql.begin(async (tx) => {
    await tx.unsafe(`SET LOCAL statement_timeout = ${WORKER_LIMITS.queryTimeoutMs}`);
    if (on.shadow) {
      const judged = ['rejected_1', 'pending_2', 'rejected_2', 'ready', 'reported'];
      const [w] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (
          SELECT 1 FROM analyzable_items a
          WHERE a.kind = 'reddit_comment' AND a.state = ANY(${judged}::text[])
            AND a.enqueued_at > now() - make_interval(hours => ${FILTER_SHADOW.windowHours})
            AND a.updated_at < now() - make_interval(mins => ${WORKER_LIMITS.shadowWaitingMin})
            AND NOT EXISTS (SELECT 1 FROM filter_scores f WHERE f.item_id = a.id AND f.model = ${FILTER_SHADOW.model})
          LIMIT ${WORKER_LIMITS.shadowWaitingCount}) x`;
      const [s] = await tx<{ last: string | null; day: number }[]>`
        SELECT max(scored_at)::text AS last, (count(*) FILTER (WHERE scored_at > now() - interval '24 hours'))::int AS day
        FROM filter_scores WHERE model = ${FILTER_SHADOW.model} AND scored_at > now() - interval '24 hours'`;
      out.shadow = { waiting: w?.n ?? 0, newestScore: asDate(s?.last), scoredLastDay: s?.day ?? 0 };
    }
    if (on.novelty) {
      const [w] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (
          SELECT 1 FROM analyzable_items q
          WHERE q.state IN ('ready', 'reported') AND q.summary IS NOT NULL
            AND q.updated_at < now() - make_interval(hours => ${WORKER_LIMITS.noveltyWaitingHours})
            AND NOT EXISTS (SELECT 1 FROM item_embeddings e WHERE e.item_id = q.id AND e.model = ${NOVELTY.model})
          LIMIT ${WORKER_LIMITS.noveltyWaitingCount}) x`;
      const [v] = await tx<{ last: string | null }[]>`
        SELECT max(created_at)::text AS last FROM item_embeddings
        WHERE model = ${NOVELTY.model} AND created_at > now() - interval '3 days'`;
      out.novelty = { waiting: w?.n ?? 0, newestVector: asDate(v?.last) };
    }
    if (on.signals) {
      const [r] = await tx<{ last: string | null }[]>`SELECT max(created_at)::text AS last FROM country_lead_runs`;
      out.signals = { lastRun: asDate(r?.last) };
    }
  });
  return out;
}

const minutesSince = (d: Date | null, now: Date) => (d ? (now.getTime() - d.getTime()) / 60_000 : null);

// `overCap`: today's spend has reached the daily cap, which stops the workers that pay for model calls (not the shadow one, whose own limit is
// `shadowPerDay`): that is the reason, not a fault.
export function workerProblems(
  f: WorkerFacts,
  now: Date,
  opts: { overCap: boolean; shadowPerDay: number; skip?: ReadonlySet<string> },
): Problem[] {
  const out: Problem[] = [];
  const skip = opts.skip ?? new Set<string>();
  const L = WORKER_LIMITS;
  const hhmm = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

  if (f.shadow && !skip.has('shadow') && f.shadow.scoredLastDay < opts.shadowPerDay) {
    const age = minutesSince(f.shadow.newestScore, now);
    if (f.shadow.waiting >= L.shadowWaitingCount && (age === null || age > L.shadowSilenceMin))
      out.push({
        key: 'worker:shadow',
        fixed: 'The filter shadow worker is scoring again',
        text: `The filter shadow worker looks stopped: ${f.shadow.waiting}+ judged comments have waited over ${L.shadowWaitingMin} min for a score and ${age === null ? 'none was scored in the last day' : `the last one was scored ${ageText(age)} ago`} (Modal down, or FILTER_URL / FILTER_KEY wrong?)`,
      });
  }

  if (f.novelty && !skip.has('novelty') && !opts.overCap) {
    const age = minutesSince(f.novelty.newestVector, now);
    if (f.novelty.waiting >= L.noveltyWaitingCount && (age === null || age > L.noveltySilenceMin))
      out.push({
        key: 'worker:novelty',
        fixed: 'The novelty worker is embedding again',
        text: `The novelty worker looks stopped: ${f.novelty.waiting}+ kept items have waited over ${L.noveltyWaitingHours} h for a vector and ${age === null ? 'none was embedded in 3 days' : `the last one was embedded ${ageText(age)} ago`}`,
      });
  }

  if (f.signals && !skip.has('signals') && !opts.overCap) {
    const slot = lastDueSlot(now, SIGNALS.hourUtc, L.signalsGraceMinutes);
    if (!f.signals.lastRun || f.signals.lastRun < slot)
      out.push({
        key: 'worker:signals',
        fixed: 'The countries job (early signals) has run',
        text: `The countries job (early signals) has not run: it runs after ${String(SIGNALS.hourUtc).padStart(2, '0')}:00 UTC and was due by ${hhmm(new Date(slot.getTime() + L.signalsGraceMinutes * 60_000))}; the last run was ${f.signals.lastRun ? hhmm(f.signals.lastRun) : 'never'}`,
      });
  }
  return out;
}

const dailyCap = () => {
  const cap = process.env.ANALYSIS_DAILY_CAP_USD;
  return cap === 'none' ? undefined : Number(cap ?? 20);
};

// One look at all of it. Throws when the database does; the caller turns that into a problem of its own (never silence).
export async function extraProblems(now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<Problem[]> {
  const skip = skipped(env);
  const on = workersOn();
  const problems = [
    ...sourceProblems(await lastBySource(), now, skip),
    ...reportProblems(await lastReports(PIPELINE.weeklyTopics), now, skip),
  ];
  if (on.shadow || on.novelty || on.signals)
    problems.push(
      ...workerProblems(await workerFacts(on), now, {
        overCap: await overBudget(dailyCap()),
        shadowPerDay: FILTER_SHADOW.perDay,
        skip,
      }),
    );
  return problems;
}

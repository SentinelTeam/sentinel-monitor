// The weekly report: one job behind one lease, once a week. It reads the newest daily digest of each of the seven days that end
// on the week's last one, has the model group each desk's points across the days into storylines (map) and write the top of the
// report (reduce), checks every reference, and stores the report in weekly_digests. It reads no items: a storyline refers to
// daily points, and those refer to items. If anything fails before the insert, nothing is saved.
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, PIPELINE, PROMPTS } from '../config';
import { clip, loadPrompt } from '../items';
import { isAnswerError } from '../lib/llm-error';
import { callJson } from '../lib/openrouter';
import { dropLease, takeLease } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { ReportContent } from './report-schema';
import { windowOfDate } from './report';
import { WeeklyContent } from './weekly-schema';

const LEASE_NAME = 'weekly';
const LEASE_SECONDS = 30 * 60;

// ── when a weekly report is due ─────────────────────────────────────────

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// The week that last ended: the latest `dayUtc` (0 = Sunday) at `hourUtc` that is not after `now`. Its date is the date of the
// last daily report in the week (the report of that date covers up to 06:00 UTC on it), and the week is the 7 dates ending there.
export function weeklyWindow(now: Date, dayUtc = PIPELINE.weeklyDayUtc, hourUtc = PIPELINE.weeklyHourUtc): { weekEnd: string; dates: string[] } {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  while (at.getUTCDay() !== dayUtc || at > now) at.setUTCDate(at.getUTCDate() - 1);
  return weekEndingOn(at.toISOString().slice(0, 10));
}

export function weekEndingOn(weekEnd: string, days = PIPELINE.weeklyDays): { weekEnd: string; dates: string[] } {
  return { weekEnd, dates: Array.from({ length: days }, (_, i) => addDays(weekEnd, i - days + 1)) };
}

// True when the week that last ended has no report yet and the daily report of its last day exists (the weekly is built on it).
export async function weeklyDue(now = new Date()): Promise<boolean> {
  const { weekEnd } = weeklyWindow(now);
  const [done] = await sql`SELECT 1 FROM weekly_digests WHERE week_end = ${weekEnd}::date LIMIT 1`;
  if (done) return false;
  const [daily] = await sql`SELECT 1 FROM digests WHERE date = ${weekEnd}::date LIMIT 1`;
  return !!daily;
}

// ── reading the daily reports ───────────────────────────────────────────

interface DailyPoint {
  ref: string; // what the model sees: w1, w2…
  digestId: number;
  date: string;
  desk: string;
  label: string;
  pointId: string;
  headline: string;
  text: string;
}

interface Week {
  days: { date: string; digestId: number }[];
  points: DailyPoint[];
}

// The newest daily digest of each date, oldest day first, and all their points.
async function readWeek(dates: string[], log: (m: string) => void): Promise<Week> {
  const rows = await sql<{ id: number; date: string; content: unknown }[]>`
    SELECT DISTINCT ON (date) id::int, date::text, content FROM digests
    WHERE date::text = ANY(${dates}::text[]) ORDER BY date, id DESC`;
  const days: Week['days'] = [];
  const points: DailyPoint[] = [];
  for (const row of rows) {
    const parsed = ReportContent.safeParse(row.content);
    if (!parsed.success) {
      log(`weekly: the daily report of ${row.date} (id ${row.id}) does not match the report schema, left out`);
      continue;
    }
    days.push({ date: row.date, digestId: row.id });
    for (const section of parsed.data.sections)
      for (const p of section.points)
        points.push({ ref: `w${points.length + 1}`, digestId: row.id, date: row.date, desk: section.desk, label: section.label, pointId: p.id, headline: p.headline, text: p.text });
  }
  return { days, points };
}

// ── the model's two steps ───────────────────────────────────────────────

const SectionAnswer = z.strictObject({
  storylines: z.array(z.strictObject({ headline: z.string(), text: z.string(), points: z.array(z.string()) })),
});
const SummaryAnswer = z.strictObject({ summary: z.string(), section_order: z.array(z.string()), top: z.array(z.string()) });

interface Storyline {
  headline: string;
  text: string;
  points: DailyPoint[];
}

const short = (date: string) => date.slice(5); // 10-07

function renderPoints(points: DailyPoint[]): string {
  return points.map((p) => `[${p.ref}] ${short(p.date)} · ${p.headline}\n${clip(p.text, 400)}`).join('\n\n');
}

// A point the model left out, or a whole chunk it could not answer: one storyline per point, with the point's own text.
const mechanical = (p: DailyPoint): Storyline => ({ headline: p.headline, text: p.text, points: [p] });

// Keep only what refers to points we sent, each point once; whatever the model left out becomes its own storyline.
export function cleanStorylines(answer: z.infer<typeof SectionAnswer>, chunk: DailyPoint[]): Storyline[] {
  const byRef = new Map(chunk.map((p) => [p.ref, p]));
  const used = new Set<string>();
  const out: Storyline[] = [];
  for (const s of answer.storylines) {
    const points = [...new Set(s.points)].flatMap((ref) => (byRef.has(ref) && !used.has(ref) ? [byRef.get(ref)!] : []));
    if (!points.length || !s.headline.trim() || !s.text.trim()) continue;
    points.forEach((p) => used.add(p.ref));
    out.push({ headline: clip(s.headline.trim(), 200), text: clip(s.text.trim(), 2000), points });
  }
  for (const p of chunk) if (!used.has(p.ref)) out.push(mechanical(p));
  return out;
}

// ── the job ─────────────────────────────────────────────────────────────

export type WeeklyOutcome =
  | { status: 'done'; weeklyId: number; days: number; points: number; storylines: number; costUsd: number }
  | { status: 'nothing' } // no daily report in the week
  | { status: 'busy' }
  | { status: 'over-budget' }
  | { status: 'failed'; error: string };

// `weekEnd`: the date of the last daily report of the week (default: the week that last ended).
export async function weeklyOnce(
  owner: string,
  opts: { now?: Date; dailyCapUsd?: number; weekEnd?: string; log?: (m: string) => void } = {},
): Promise<WeeklyOutcome> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date();
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget' };
  if (!(await takeLease(LEASE_NAME, owner, LEASE_SECONDS))) return { status: 'busy' };
  try {
    const week = opts.weekEnd ? weekEndingOn(opts.weekEnd) : weeklyWindow(now);
    const { days, points } = await readWeek(week.dates, log);
    if (!points.length) return { status: 'nothing' };
    let cost = 0;
    const onUsage = (model: string) => {
      const record = recordSpend('report', model);
      return async (u: Parameters<typeof record>[0]) => {
        cost += u.costUsd;
        await record(u);
      };
    };

    // Map: each desk's points of the whole week, in chunks. A provider failure stops the job (nothing is saved); an answer we
    // cannot use for a chunk falls back to one storyline per point.
    const labels = new Map(points.map((p) => [p.desk, p.label]));
    const byDesk = new Map<string, DailyPoint[]>();
    for (const p of points) byDesk.set(p.desk, [...(byDesk.get(p.desk) ?? []), p]);
    const sections: { desk: string; storylines: Storyline[] }[] = [];
    for (const [desk, deskPoints] of byDesk) {
      const system = loadPrompt(PROMPTS.weeklySection, { DESK: labels.get(desk)! });
      const storylines: Storyline[] = [];
      for (let from = 0; from < deskPoints.length; from += PIPELINE.weeklyPointsPerCall) {
        const chunk = deskPoints.slice(from, from + PIPELINE.weeklyPointsPerCall);
        try {
          const answer = await callJson({
            model: MODELS.report, effort: EFFORT.report, system, user: renderPoints(chunk),
            schema: SectionAnswer, schemaName: 'weekly_section', onUsage: onUsage(MODELS.report),
          });
          storylines.push(...cleanStorylines(answer, chunk));
        } catch (e) {
          if (!isAnswerError(e)) throw e;
          log(`weekly desk ${desk}: unusable answer, one storyline per point (${(e as Error).message})`);
          storylines.push(...chunk.map(mechanical));
        }
      }
      sections.push({ desk, storylines });
    }

    const id = (desk: string, n: number) => `${desk}.${n + 1}`;
    const known = new Map(sections.map((s) => [s.desk, s.storylines.length]));
    const validStoryline = (sid: string) => sections.some((s) => s.storylines.some((_, n) => id(s.desk, n) === sid));

    // Reduce: the top of the report and the order of the sections.
    let summary = '';
    let order = sections.map((s) => s.desk).sort((a, b) => known.get(b)! - known.get(a)!);
    let top: string[] = sections.flatMap((s) => s.storylines.slice(0, 1).map((_, n) => id(s.desk, n))).slice(0, 3);
    try {
      const listing = sections
        .map((s) => `DESK ${s.desk} (${labels.get(s.desk)})\n${s.storylines.map((l, n) => `${id(s.desk, n)} · ${l.headline} (${[...new Set(l.points.map((p) => short(p.date)))].join(', ')})`).join('\n')}`)
        .join('\n\n');
      const answer = await callJson({
        model: MODELS.report, effort: EFFORT.report, system: loadPrompt(PROMPTS.weeklySummary), user: listing,
        schema: SummaryAnswer, schemaName: 'weekly_summary', onUsage: onUsage(MODELS.report),
      });
      summary = clip(answer.summary.trim(), 3000);
      const asked = [...new Set(answer.section_order.filter((d) => known.has(d)))];
      order = [...asked, ...order.filter((d) => !asked.includes(d))];
      const topAsked = [...new Set(answer.top.filter(validStoryline))].slice(0, 6);
      if (topAsked.length) top = topAsked;
    } catch (e) {
      if (!isAnswerError(e)) throw e;
      log(`weekly summary: unusable answer, report without it (${(e as Error).message})`);
    }

    const content = WeeklyContent.parse({
      version: 1,
      weekEnd: week.weekEnd,
      days,
      generatedAt: now.toISOString(),
      summary,
      top,
      sections: order.map((desk) => ({
        desk,
        label: labels.get(desk)!,
        storylines: sections.find((s) => s.desk === desk)!.storylines.map((l, n) => ({
          id: id(desk, n),
          headline: l.headline,
          text: l.text,
          dates: [...new Set(l.points.map((p) => p.date))].sort(),
          points: l.points.map((p) => ({ digestId: p.digestId, pointId: p.pointId })),
        })),
      })),
      counts: { days: days.length, points: points.length, storylines: sections.reduce((n, s) => n + s.storylines.length, 0), sections: sections.length },
    });

    const start = windowOfDate(week.dates[0]!).start;
    const end = windowOfDate(week.weekEnd).end;
    const weeklyId = await sql.begin(async (tx) => {
      const [run] = await tx<{ id: number }[]>`
        INSERT INTO runs (pipeline, window_start, window_end, models, prompt_versions, status, cost_usd, counts, finished_at)
        VALUES ('weekly', ${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, ${[MODELS.report]},
                ${[PROMPTS.weeklySection, PROMPTS.weeklySummary]}, 'done', ${cost.toFixed(4)}, ${JSON.stringify(content.counts)}::jsonb, now())
        RETURNING id::int`;
      const [w] = await tx<{ id: number }[]>`
        INSERT INTO weekly_digests (week_end, run_id, content) VALUES (${content.weekEnd}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb) RETURNING id::int`;
      return w!.id;
    });
    log(`weekly ${content.weekEnd}: ${days.length} days, ${points.length} points, ${content.counts.storylines} storylines, ${content.counts.sections} sections, $${cost.toFixed(3)}`);
    return { status: 'done', weeklyId, days: days.length, points: points.length, storylines: content.counts.storylines, costUsd: cost };
  } catch (e) {
    return { status: 'failed', error: (e as Error).message };
  } finally {
    await dropLease(LEASE_NAME, owner);
  }
}

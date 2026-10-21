// Add citations to a weekly report that is already stored: the top storylines and the week in brief are written again, sentence by
// sentence with their sources (citeTop in weekly.ts, the same step the weekly job ends with). Nothing else in the report changes.
// The result is stored as one more row for that week (the newest counts); the row it started from is left as it was.
// It needs the daily digests the weekly was built from: they are read by id, so they are the exact ones it refers to.
import { clip } from '../items';
import { client as sql } from '../../store/db';
import { insertWeekly, topicFilter } from '../../store/weekly-topic';
import { MODELS, PROMPTS, WEEKLY_TOPICS } from '../config';
import { dropLease, takeLease } from '../lib/queue';
import { overBudget } from '../lib/spend';
import { windowOfDate } from './report';
import { citeTop, modelCalls, readDigests, type Claim } from './weekly';
import { WeeklyContent } from './weekly-schema';

export type CiteOutcome =
  | { status: 'done'; weeklyId: number; storylines: number; brief: boolean; costUsd: number }
  | {
      status: 'dry-run';
      storylines: number;
      brief: boolean;
      costUsd: number;
      claims: Record<string, Claim[]>;
      summaryClaims?: Claim[];
    }
  | { status: 'not-found' | 'busy' | 'over-budget' }
  | { status: 'failed'; error: string };

// `weeklyId`: a row of weekly_digests; or `weekEnd`: the newest row of that week; or neither: the newest weekly there is.
// `topic` picks among the topic weeklies ("ai"); without it only general weeklies are looked at, never a topic one.
export async function citeWeekly(
  owner: string,
  opts: {
    weeklyId?: number;
    weekEnd?: string;
    topic?: string;
    dryRun?: boolean;
    dailyCapUsd?: number;
    log?: (m: string) => void;
  } = {},
): Promise<CiteOutcome> {
  const log = opts.log ?? (() => {});
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget' };
  if (!(await takeLease('weekly', owner, 30 * 60))) return { status: 'busy' };
  try {
    const [row] =
      opts.weeklyId !== undefined
        ? await sql<
            { id: number; content: unknown }[]
          >`SELECT id::int, content FROM weekly_digests WHERE id = ${opts.weeklyId}`
        : opts.weekEnd
          ? await sql<
              { id: number; content: unknown }[]
            >`SELECT id::int, content FROM weekly_digests WHERE week_end = ${opts.weekEnd}::date ${(await topicFilter(opts.topic)).where} ORDER BY id DESC LIMIT 1`
          : await sql<
              { id: number; content: unknown }[]
            >`SELECT id::int, content FROM weekly_digests WHERE true ${(await topicFilter(opts.topic)).where} ORDER BY week_end DESC, id DESC LIMIT 1`;
    if (!row) return { status: 'not-found' };
    const weekly = WeeklyContent.parse(row.content);
    const topic = weekly.topic ? WEEKLY_TOPICS[weekly.topic] : undefined;

    // The daily points the weekly refers to, by "<digest id>/<point id>".
    const dailies = await readDigests(
      weekly.days.map((d) => d.digestId),
      log,
    );
    const point = new Map(dailies.points.map((p) => [`${p.digestId}/${p.pointId}`, p]));
    const storylines = new Map(weekly.sections.flatMap((s) => s.storylines).map((l) => [l.id, l]));
    const top = weekly.top.flatMap((id) => {
      const l = storylines.get(id);
      return l
        ? [
            {
              id,
              headline: l.headline,
              severity: l.severity,
              points: l.points.flatMap((r) => point.get(`${r.digestId}/${r.pointId}`) ?? []),
            },
          ]
        : [];
    });

    const { ask, cost } = modelCalls();
    const { claimsOf, summaryClaims, themes, bottomLine } = await citeTop(top, ask, log, topic);

    const content = WeeklyContent.parse({
      ...weekly,
      generatedAt: new Date().toISOString(),
      ...(summaryClaims ? { summary: clip(summaryClaims.map((c) => c.text).join(' '), 3000), summaryClaims } : {}),
      ...(themes ? { themes } : {}),
      ...(bottomLine ? { bottomLine } : {}),
      sections: weekly.sections.map((s) => ({
        ...s,
        storylines: s.storylines.map((l) => {
          const claims = claimsOf.get(l.id);
          return claims ? { ...l, text: clip(claims.map((c) => c.text).join(' '), 2500), claims } : l;
        }),
      })),
    });
    log(
      `citations for weekly ${row.id} (${weekly.weekEnd}): ${claimsOf.size} of ${top.length} top storylines, brief ${summaryClaims ? 'yes' : 'no'}, $${cost().toFixed(3)}`,
    );

    if (opts.dryRun) {
      return {
        status: 'dry-run',
        storylines: claimsOf.size,
        brief: !!summaryClaims,
        costUsd: cost(),
        claims: Object.fromEntries(claimsOf),
        summaryClaims,
      };
    }
    const start = windowOfDate(weekly.days[0]!.date).start;
    const end = windowOfDate(weekly.weekEnd).end;
    const weeklyId = await sql.begin(async (tx) => {
      const [run] = await tx<{ id: number }[]>`
        INSERT INTO runs (pipeline, window_start, window_end, models, prompt_versions, status, cost_usd, counts, finished_at)
        VALUES ('weekly', ${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, ${[MODELS.report]},
                ${[PROMPTS.weeklyCited, weekly.topic ? PROMPTS.weeklyTopicBrief : PROMPTS.weeklyBrief]}, 'done', ${cost().toFixed(4)}, ${JSON.stringify(content.counts)}::jsonb, now())
        RETURNING id::int`;
      return insertWeekly(tx as unknown as typeof sql, {
        weekEnd: content.weekEnd,
        topic: weekly.topic,
        runId: run!.id,
        content,
      });
    });
    return { status: 'done', weeklyId, storylines: claimsOf.size, brief: !!summaryClaims, costUsd: cost() };
  } catch (e) {
    return { status: 'failed', error: (e as Error).message };
  } finally {
    await dropLease('weekly', owner);
  }
}

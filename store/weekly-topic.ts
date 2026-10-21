// weekly_digests.topic arrived with migration 0004. Until a database has it, code that runs against it must keep working for the
// general weekly (the old behaviour) instead of failing on a missing column: deploying the new code before `pnpm db:migrate`
// must not take the weekly report down. Once the column is there it is remembered; before, it is looked for again each time.
import { client as sql } from './db';

let present = false;

export async function weeklyHasTopic(): Promise<boolean> {
  if (present) return true;
  const [row] =
    await sql`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'weekly_digests' AND column_name = 'topic'`;
  present = !!row;
  return present;
}

export const forgetWeeklyTopic = () => {
  present = false;
};

// "AND topic IS NOT DISTINCT FROM <topic>": the general weekly (no topic) or the weeklies about one topic. Without the column there
// are no topic weeklies: a topic asks for nothing, no topic asks for everything (all rows are general).
// Returned inside an object: postgres.js runs a query fragment that is awaited, so it must not be the awaited value itself.
export async function topicFilter(topic?: string) {
  if (await weeklyHasTopic()) return { where: sql`AND topic IS NOT DISTINCT FROM ${topic ?? null}` };
  return { where: topic ? sql`AND false` : sql`` };
}

export async function insertWeekly(
  tx: typeof sql,
  w: { weekEnd: string; topic?: string; runId: number; content: unknown },
): Promise<number> {
  const json = JSON.stringify(w.content);
  if (await weeklyHasTopic()) {
    const [r] = await tx<
      { id: number }[]
    >`INSERT INTO weekly_digests (week_end, topic, run_id, content) VALUES (${w.weekEnd}::date, ${w.topic ?? null}, ${w.runId}, ${json}::jsonb) RETURNING id::int`;
    return r!.id;
  }
  if (w.topic)
    throw new Error('weekly_digests has no topic column yet: run pnpm db:migrate before making a weekly about a topic');
  const [r] = await tx<
    { id: number }[]
  >`INSERT INTO weekly_digests (week_end, run_id, content) VALUES (${w.weekEnd}::date, ${w.runId}, ${json}::jsonb) RETURNING id::int`;
  return r!.id;
}

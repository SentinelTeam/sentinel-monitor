// The report of shadow mode (analyze/steps/filter-shadow.ts): what the filter in front of stage 1 would have done to the comments it scored, against what
// stage 1 and stage 2 really decided. Read only; numbers and subreddit names, never a comment's text.
//   cut-off    a comment is DROPPED when its score is under the cut-off. 0.0171 is the one that kept 99% of the passes on the validation split.
//   passes     comments stage 1 passed on (pending_2, rejected_2, ready, reported); KEPT: the ones stage 2 kept (ready, reported).
//   unweighted every scored comment counts once. The training figures were weighted (rejected rows were a 1-in-43 sample); these need no weights.
//   immature   a pass still in pending_2 has no stage 2 verdict yet, so 'kept' is counted on the ones stage 2 has judged and the recent days are incomplete.
import { client as sql } from '../../store/db';

export const DEFAULT_CUT = 0.0171;
export const SWEEP = [0.003, 0.006, 0.01, 0.0171, 0.03, 0.05, 0.1];

export interface Tally {
  scored: number;
  dropped: number;
  passes: number;
  passesLost: number;
  kept: number;
  keptLost: number;
}
export interface Report {
  model: string;
  cut: number;
  since: string;
  total: Tally;
  sweep: { cut: number; droppedPct: number; passesKeptPct: number | null; keptLost: number }[];
  byPostVerdict: Record<string, Tally>;
  byDay: Record<string, Tally>;
  bySubreddit: Record<string, Tally>; // the busiest subreddits only
}

interface Row extends Tally {
  k: string;
}
const num = (x: unknown) => Number(x ?? 0);
const tally = (r: Record<string, unknown>): Tally => ({
  scored: num(r.scored),
  dropped: num(r.dropped),
  passes: num(r.passes),
  passesLost: num(r.passes_lost),
  kept: num(r.kept),
  keptLost: num(r.kept_lost),
});

export async function filterReport(opts: {
  model: string;
  days: number;
  cut?: number;
  topSubreddits?: number;
}): Promise<Report> {
  const cut = opts.cut ?? DEFAULT_CUT;
  const top = opts.topSubreddits ?? 15;
  const base = sql`
    FROM filter_scores f
    JOIN analyzable_items a ON a.id = f.item_id
    JOIN reddit_comments c ON c.id = a.reddit_comment_id
    JOIN reddit_posts p ON p.id = c.post_id
    JOIN reddit_subreddits s ON s.id = p.subreddit_id
    LEFT JOIN analyzable_items ap ON ap.reddit_post_id = p.id
    WHERE f.model = ${opts.model} AND f.scored_at > now() - make_interval(days => ${opts.days})
      AND a.state IN ('rejected_1', 'pending_2', 'rejected_2', 'ready', 'reported')`;
  const passed = sql`a.state <> 'rejected_1'`;
  const kept = sql`a.state IN ('ready', 'reported')`;
  const cols = sql`
    count(*) AS scored,
    count(*) FILTER (WHERE f.score < ${cut}) AS dropped,
    count(*) FILTER (WHERE ${passed}) AS passes,
    count(*) FILTER (WHERE ${passed} AND f.score < ${cut}) AS passes_lost,
    count(*) FILTER (WHERE ${kept}) AS kept,
    count(*) FILTER (WHERE ${kept} AND f.score < ${cut}) AS kept_lost`;
  const group = async (key: ReturnType<typeof sql>, extra = sql``) =>
    Object.fromEntries(
      (await sql<Row[]>`SELECT ${key} AS k, ${cols} ${base} GROUP BY 1 ${extra}`).map((r) => [
        String(r.k),
        tally(r as never),
      ]),
    );

  const [t] = await sql`SELECT ${cols}, min(f.scored_at)::text AS since ${base}`;
  const sweepCols = SWEEP.map(
    (c, i) =>
      sql`count(*) FILTER (WHERE f.score < ${c}) AS d${sql.unsafe(String(i))},
          count(*) FILTER (WHERE ${passed} AND f.score < ${c}) AS pl${sql.unsafe(String(i))},
          count(*) FILTER (WHERE ${kept} AND f.score < ${c}) AS kl${sql.unsafe(String(i))}`,
  );
  const [s] =
    await sql`SELECT count(*) AS n, count(*) FILTER (WHERE ${passed}) AS p, ${sweepCols.reduce((a, b) => sql`${a}, ${b}`)} ${base}`;
  const n = num(s!.n);
  const p = num(s!.p);
  return {
    model: opts.model,
    cut,
    since: String(t!.since ?? ''),
    total: tally(t!),
    sweep: SWEEP.map((c, i) => ({
      cut: c,
      droppedPct: n ? (100 * num(s![`d${i}`])) / n : 0,
      passesKeptPct: p ? (100 * (p - num(s![`pl${i}`]))) / p : null,
      keptLost: num(s![`kl${i}`]),
    })),
    byPostVerdict: await group(
      sql`coalesce(CASE WHEN ap.state = 'rejected_1' THEN 'post rejected' WHEN ap.state IS NULL THEN 'post unknown' ELSE 'post passed' END, 'post unknown')`,
    ),
    byDay: await group(sql`to_char(a.enqueued_at AT TIME ZONE 'utc', 'YYYY-MM-DD')`),
    bySubreddit: Object.fromEntries(
      Object.entries(await group(sql`s.name`))
        .sort((x, y) => y[1].scored - x[1].scored)
        .slice(0, top),
    ),
  };
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const line = (name: string, t: Tally) =>
  `${name.padEnd(18)} ${String(t.scored).padStart(8)}  dropped ${pct(t.dropped, t.scored).padStart(6)}  passes ${String(t.passes).padStart(5)} lost ${String(t.passesLost).padStart(4)} (${pct(t.passesLost, t.passes)})  kept ${String(t.kept).padStart(4)} lost ${t.keptLost}`;

export function formatReport(r: Report): string {
  const out = [
    `Shadow mode · ${r.model} · cut-off ${r.cut} · scored since ${r.since.slice(0, 16)} UTC`,
    '',
    line('all', r.total),
    '',
  ];
  out.push('Cut-off sweep (share of scored comments dropped, share of stage 1 passes kept, stage 2 kept lost):');
  for (const s of r.sweep) {
    out.push(
      `  ${String(s.cut).padEnd(7)} dropped ${s.droppedPct.toFixed(1).padStart(5)}%  passes kept ${s.passesKeptPct === null ? '-' : s.passesKeptPct.toFixed(2) + '%'}  kept lost ${s.keptLost}`,
    );
  }
  for (const [title, g] of [
    ['By post verdict', r.byPostVerdict],
    ['By day (enqueued, UTC)', r.byDay],
    ['By subreddit (busiest)', r.bySubreddit],
  ] as const) {
    out.push(
      '',
      `${title}:`,
      ...Object.entries(g)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, t]) => '  ' + line(k, t)),
    );
  }
  out.push(
    '',
    "Note: a pass still waiting for stage 2 counts as a pass but not as kept, so 'kept' is incomplete for the last day or two.",
  );
  return out.join('\n');
}

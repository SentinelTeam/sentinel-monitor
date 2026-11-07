// Scores every Reddit comment that stage 2 approved (state ready / reported) since --since with the filter endpoint (sentinel_v2 on Modal),
// to see whether the filter would have dropped any real positive. The shadow worker only scores the last 24 hours, so older positives have no score.
// Reads the database in a READ ONLY transaction; writes NOTHING to it (not filter_scores). Needs FILTER_URL and FILTER_KEY in .env.
//
//   pnpm tsx analyze/experiments/filter-score-positives.ts --out analyze/experiments/data/positives-scored.json [--since 2026-10-09] [--dry]
//
// The output has ids, stage 1 score, importance and the filter score: no comment text, so it can be shared. --dry only counts the rows.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { client as sql } from '../../store/db';
import { FILTER_SHADOW } from '../config';
import { scoreRemote } from '../steps/filter-shadow';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const out = arg('out');
const since = arg('since', '2026-10-09')!;
const dry = process.argv.includes('--dry');
if (!out && !dry) throw new Error('--out <file> is required (use analyze/experiments/data/, which git ignores)');
if (!dry && (!FILTER_SHADOW.url || !FILTER_SHADOW.key)) throw new Error('FILTER_URL / FILTER_KEY are missing in .env');

interface Row {
  id: number;
  post_title: string | null;
  post_state: string | null;
  comment: string;
  state: string;
  score_1: number | null;
  importance: number | null;
}

const rows = await sql.begin('read only', async (tx) => {
  await tx`SET LOCAL statement_timeout = '120s'`;
  return tx<Row[]>`
    SELECT a.id::int AS id, p.title AS post_title, ap.state AS post_state, left(c.body, ${FILTER_SHADOW.clipChars}) AS comment,
           a.state, a.score_1, a.importance
    FROM analyzable_items a
    JOIN reddit_comments c ON c.id = a.reddit_comment_id
    JOIN reddit_posts p ON p.id = c.post_id
    LEFT JOIN analyzable_items ap ON ap.reddit_post_id = p.id
    WHERE a.kind = 'reddit_comment' AND a.state IN ('ready', 'reported') AND a.enqueued_at > ${since}::timestamptz
    ORDER BY a.id`;
});
console.log(`${rows.length} stage 2 positives since ${since}`);
if (dry) {
  await sql.end();
  process.exit(0);
}

const scored: { id: number; state: string; score_1: number | null; importance: number | null; filter: number }[] = [];
for (let i = 0; i < rows.length; i += FILTER_SHADOW.batch) {
  const batch = rows.slice(i, i + FILTER_SHADOW.batch);
  const scores = await scoreRemote(batch);
  batch.forEach((r, j) =>
    scored.push({ id: r.id, state: r.state, score_1: r.score_1, importance: r.importance, filter: scores[j]! }),
  );
  console.log(`scored ${scored.length}/${rows.length}`);
}
await sql.end();

const cuts = [0.002, 0.005, 0.01, 0.0171, 0.02, 0.05, 0.1, 0.5];
const lost = cuts.map((cut) => {
  const below = scored.filter((s) => s.filter < cut);
  return { cut, lost: below.length, lost_importance_ge_8: below.filter((s) => (s.importance ?? 0) >= 8).length };
});
const sorted = scored.map((s) => s.filter).sort((a, b) => a - b);
const result = {
  made_at: new Date().toISOString(),
  since,
  model: FILTER_SHADOW.model,
  n: scored.length,
  min_score: sorted[0],
  p01: sorted[Math.floor(sorted.length * 0.01)],
  p05: sorted[Math.floor(sorted.length * 0.05)],
  lost_by_cut: lost,
  items: scored,
};
const path = resolve(out!);
mkdirSync(dirname(path), { recursive: true });
writeFileSync(path, JSON.stringify(result, null, 1));
console.log(JSON.stringify({ ...result, items: undefined }, null, 1));
console.log(`written ${path}`);

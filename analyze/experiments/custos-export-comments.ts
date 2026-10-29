// Export Reddit comments with what stage 1 decided, to try a classifier in front of stage 1 (the Custos verifier, or any other) on our own labels.
// Reads the real database in a READ ONLY transaction and writes one JSON line per comment to a file. The text is other people's, with names in it,
// and must never be committed (Custos' data policy), so the file must be outside the repository or in a place git IGNORES (analyze/experiments/data/):
// the script refuses any other path. Nothing is written to the database.
//
//   pnpm tsx analyze/experiments/custos-export-comments.ts --out analyze/experiments/data/comments.jsonl [--days 14] [--pos 3000] [--neg 17000]
//
// Who is in the sample (comments queued in the last --days days, and judged by stage 1):
//   positives   the ones that passed stage 1 (state pending_2, rejected_2, ready, reported), at most --pos of them;
//   negatives   the ones stage 1 rejected, a sample of about --neg.
// Both samples are taken by a hash of the item's id, so the same command gives the same rows. Each row has a `weight`: how many comments of its
// group it stands for (total of the group / rows taken), so the real mix can be rebuilt (the negatives are 99.8% of the stream). The totals
// are in <out>.manifest.json. Row fields are the structured parts, not a built string: the post's title (what stage 1 always shows with a
// comment), the post's body (shown only when the post is in the same batch), and the comment, so a text can be built several ways.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { client as sql } from '../../store/db';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};

const out = arg('out');
const days = Number(arg('days', '14'));
const posTarget = Number(arg('pos', '3000'));
const negTarget = Number(arg('neg', '17000'));
if (!out) throw new Error('--out <file> is required: a path outside the repository');
if (!Number.isFinite(days) || days <= 0 || !Number.isFinite(posTarget) || !Number.isFinite(negTarget))
  throw new Error('--days, --pos and --neg must be numbers');
const outPath = resolve(out);
const inRepo = !relative(resolve('.'), outPath).startsWith('..');
// In the repository only where git ignores the path: the file would otherwise show up as new and one `git add .` could commit it.
const gitIgnores = (path: string) => spawnSync('git', ['check-ignore', '-q', path]).status === 0;
if (inRepo && !gitIgnores(outPath))
  throw new Error(
    `${outPath} is inside the repository and git does not ignore it: use analyze/experiments/data/ or a path outside the repository`,
  );

const PASSED = ['pending_2', 'rejected_2', 'ready', 'reported'];
const KEPT = ['ready', 'reported'];
const CLIP = 2000; // a comment or a post body is cut here; stage 1 shows 600 of it, so there is room to try other lengths

interface Row {
  id: string;
  comment_id: string;
  post_id: string;
  subreddit: string;
  post_title: string;
  post_body: string | null;
  comment: string | null;
  published_at: string;
  collected_at: string;
  text_hash: string;
  state: string;
  relevant: boolean | null;
  score_1: number | null;
  importance: number | null;
  model_1: string | null;
  prompt_1: string | null;
  post_state: string | null;
}

const since = new Date(Date.now() - days * 86_400_000).toISOString();

const result = await sql.begin('read only', async (tx) => {
  await tx`SET LOCAL statement_timeout = '180s'`;
  const [totals] = await tx<{ pos: string; neg: string }[]>`
    SELECT count(*) FILTER (WHERE state = ANY(${PASSED}))::text AS pos, count(*) FILTER (WHERE state = 'rejected_1')::text AS neg
    FROM analyzable_items WHERE kind = 'reddit_comment' AND enqueued_at > ${since}::timestamptz`;
  const pos = Number(totals!.pos);
  const neg = Number(totals!.neg);
  // Every k-th comment by a hash of its id (k = 1 takes all of them).
  const kPos = Math.max(1, Math.floor(pos / posTarget));
  const kNeg = Math.max(1, Math.floor(neg / negTarget));
  const rows = await tx<Row[]>`
    SELECT a.id::text, c.id::text AS comment_id, p.id::text AS post_id, s.name AS subreddit, p.title AS post_title,
           left(p.body, ${CLIP}) AS post_body, left(c.body, ${CLIP}) AS comment,
           c.published_at::text, c.collected_at::text, md5(coalesce(c.body, '')) AS text_hash,
           a.state, a.relevant, a.score_1, a.importance, a.model_1, a.prompt_1, ap.state AS post_state
    FROM analyzable_items a
    JOIN reddit_comments c ON c.id = a.reddit_comment_id
    JOIN reddit_posts p ON p.id = c.post_id
    JOIN reddit_subreddits s ON s.id = p.subreddit_id
    LEFT JOIN analyzable_items ap ON ap.reddit_post_id = p.id
    WHERE a.kind = 'reddit_comment' AND a.enqueued_at > ${since}::timestamptz
      AND ((a.state = ANY(${PASSED}) AND (hashint8(a.id)::bigint & 2147483647) % ${kPos} = 0)
        OR (a.state = 'rejected_1' AND (hashint8(a.id)::bigint & 2147483647) % ${kNeg} = 0))
    ORDER BY a.id`;
  return { pos, neg, kPos, kNeg, rows };
});

const taken = (passed: boolean) => result.rows.filter((r) => PASSED.includes(r.state) === passed).length;
const posTaken = taken(true);
const negTaken = taken(false);
const posWeight = posTaken ? result.pos / posTaken : 0;
const negWeight = negTaken ? result.neg / negTaken : 0;

const lines = result.rows.map((r) => {
  const passed = PASSED.includes(r.state);
  return JSON.stringify({
    id: Number(r.id),
    comment_id: Number(r.comment_id),
    post_id: Number(r.post_id),
    subreddit: r.subreddit,
    post_title: r.post_title,
    post_body: r.post_body,
    comment: r.comment,
    published_at: r.published_at,
    collected_at: r.collected_at,
    text_hash: r.text_hash,
    // What stage 1 decided, and what became of the comment.
    passed1: passed,
    kept: KEPT.includes(r.state),
    state: r.state,
    relevant: r.relevant,
    score_1: r.score_1,
    importance: r.importance,
    model_1: r.model_1,
    prompt_1: r.prompt_1,
    post_state: r.post_state, // whether the comment's own post went on (a comment under a post that passed goes to stage 2 with a middling score)
    weight: passed ? posWeight : negWeight,
  });
});

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, lines.join('\n') + '\n');
writeFileSync(
  `${outPath}.manifest.json`,
  JSON.stringify(
    {
      made_at: new Date().toISOString(),
      since,
      days,
      total_passed: result.pos,
      total_rejected: result.neg,
      every_kth_passed: result.kPos,
      every_kth_rejected: result.kNeg,
      rows: result.rows.length,
      rows_passed: posTaken,
      rows_rejected: negTaken,
      weight_passed: posWeight,
      weight_rejected: negWeight,
      kept_in_sample: result.rows.filter((r) => KEPT.includes(r.state)).length,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `${result.rows.length} comments -> ${outPath}: ${posTaken} passed stage 1 (of ${result.pos}, weight ${posWeight.toFixed(2)}), ${negTaken} rejected (of ${result.neg}, weight ${negWeight.toFixed(2)})`,
);
await sql.end();

// Export Reddit comments with stage 1's verdicts as a TRAINING set for a filter in front of stage 1 (Custos, fine-tuned on our own labels).
// Reads the real database in a READ ONLY transaction and writes one JSON line per comment, with the train / val / test split already made, to a file
// OUTSIDE the repository or in a place git ignores (analyze/experiments/data/): the text is other people's, with names in it, and is never committed.
//
//   pnpm tsx analyze/experiments/custos-export-training.ts --out analyze/experiments/data/training-comments-30d.jsonl
//        [--days 30] [--pos 30000] [--neg 150000] [--test-days 3] [--val-days 3] [--heldout 10]
//
// WHO is in it: comments a MODEL judged at stage 1 (so they have a verdict) in the last --days days, EXCEPT the ones the rule of
// PIPELINE.commentPrefilter would skip now (a short comment under a post stage 1 rejected): that rule runs before any filter, so the filter only
// ever sees the rest, and the rest is the harder stream. (`comments-14d.jsonl`, from custos-export-comments.ts, is the whole stream, for measuring the
// rules and the filter together.) Those that passed stage 1 (pending_2, rejected_2, ready, reported) are taken up to --pos; the rejected ones are
// sampled to about --neg. Both samples are by a hash of the item id, so the same command gives the same rows.
//
// `weight`: how many comments of the real stream the row stands for (the group's total / rows taken), so figures can be rebuilt at the real mix. Use it
// as sample_weight when evaluating; training can use it or class weights.
//
// `split`:
//   test_new_subreddit  every comment of ~1 subreddit in --heldout (fnv1a(name) % heldout = 0): the filter never sees these subreddits
//   test                the last --test-days days (by collected_at) of the others
//   val                 the --val-days days before that
//   train               everything earlier
// A comment whose exact text is in train is dropped from val and the tests (reposts and copypasta must not leak). The last days were judged by
// DeepSeek (since 2026-10-27) and the earlier ones mostly by gpt-5.6-luna: `model_1` says which, per row.
//
// Fields are the structured parts, not a built string: post_title, post_body, comment (the training code builds the text with its own function), and
// stage 1's verdict (passed1, kept, score_1, relevant, importance, state), the post's verdict (post_state, post_score_1), subreddit, times, chars.
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { client as sql } from '../../store/db';
import { PIPELINE } from '../config';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};

const out = arg('out');
const days = Number(arg('days', '30'));
const posTarget = Number(arg('pos', '30000'));
const negTarget = Number(arg('neg', '150000'));
const testDays = Number(arg('test-days', '3'));
const valDays = Number(arg('val-days', '3'));
const heldout = Number(arg('heldout', '10'));
if (!out) throw new Error('--out <file> is required: a path outside the repository, or in analyze/experiments/data/');
for (const [name, v] of Object.entries({ days, posTarget, negTarget, testDays, valDays, heldout }))
  if (!Number.isFinite(v) || v <= 0) throw new Error(`--${name} must be a number above 0`);
const outPath = resolve(out);
const inRepo = !relative(resolve('.'), outPath).startsWith('..');
const gitIgnores = (path: string) => spawnSync('git', ['check-ignore', '-q', path]).status === 0;
if (inRepo && !gitIgnores(outPath))
  throw new Error(
    `${outPath} is inside the repository and git does not ignore it: use analyze/experiments/data/ or a path outside the repository`,
  );

const PASSED = ['pending_2', 'rejected_2', 'ready', 'reported'];
const KEPT = ['ready', 'reported'];
const JUDGED = ['rejected_1', ...PASSED];
const CLIP = 2000; // a comment is cut here (stage 1 shows 600 of it)
const BODY = 1000; // a post's text is cut here
const RULE_CHARS = PIPELINE.commentPrefilter.maxChars; // the rule's limit: a comment under a rejected post this short is never seen by a filter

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
  chars: number;
  state: string;
  relevant: boolean | null;
  score_1: number | null;
  importance: number | null;
  model_1: string | null;
  prompt_1: string | null;
  post_state: string | null;
  post_score_1: number | null;
}

// 32-bit FNV-1a: a fixed, simple hash of a subreddit's name, so the held-out subreddits are the same on every run.
const fnv1a = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
};

const since = new Date(Date.now() - days * 86_400_000).toISOString();

// The comments the filter would see: judged by a model, and not the rule's.
const seen = (alias: string, post: string) =>
  `${alias}.kind = 'reddit_comment' AND ${alias}.enqueued_at > '${since}'::timestamptz AND ${alias}.model_1 IS NOT NULL
   AND ${alias}.state = ANY('{${JUDGED.join(',')}}'::text[])
   AND (${post}.state IS DISTINCT FROM 'rejected_1' OR length(btrim(c.body)) >= ${RULE_CHARS})`;

const result = await sql.begin('read only', async (tx) => {
  await tx`SET LOCAL statement_timeout = '900s'`;
  const [totals] = await tx.unsafe<{ pos: string; neg: string }[]>(
    `SELECT count(*) FILTER (WHERE a.state = ANY('{${PASSED.join(',')}}'::text[]))::text AS pos,
            count(*) FILTER (WHERE a.state = 'rejected_1')::text AS neg
     FROM analyzable_items a JOIN reddit_comments c ON c.id = a.reddit_comment_id
     LEFT JOIN analyzable_items ap ON ap.reddit_post_id = c.post_id
     WHERE ${seen('a', 'ap')}`,
  );
  const pos = Number(totals!.pos);
  const neg = Number(totals!.neg);
  const kPos = Math.max(1, Math.floor(pos / posTarget));
  const kNeg = Math.max(1, Math.floor(neg / negTarget));
  const rows = await tx.unsafe<Row[]>(
    `SELECT a.id::text, c.id::text AS comment_id, p.id::text AS post_id, s.name AS subreddit, p.title AS post_title,
            left(p.body, ${BODY}) AS post_body, left(c.body, ${CLIP}) AS comment,
            c.published_at::text, c.collected_at::text, md5(coalesce(c.body, '')) AS text_hash, length(btrim(c.body))::int AS chars,
            a.state, a.relevant, a.score_1, a.importance, a.model_1, a.prompt_1, ap.state AS post_state, ap.score_1 AS post_score_1
     FROM analyzable_items a
     JOIN reddit_comments c ON c.id = a.reddit_comment_id
     JOIN reddit_posts p ON p.id = c.post_id
     JOIN reddit_subreddits s ON s.id = p.subreddit_id
     LEFT JOIN analyzable_items ap ON ap.reddit_post_id = p.id
     WHERE ${seen('a', 'ap')}
       AND ((a.state = ANY('{${PASSED.join(',')}}'::text[]) AND (hashint8(a.id)::bigint & 2147483647) % ${kPos} = 0)
         OR (a.state = 'rejected_1' AND (hashint8(a.id)::bigint & 2147483647) % ${kNeg} = 0))
     ORDER BY a.id`,
  );
  return { pos, neg, kPos, kNeg, rows };
});

const isPassed = (r: Row) => PASSED.includes(r.state);
const posTaken = result.rows.filter(isPassed).length;
const negTaken = result.rows.length - posTaken;
const posWeight = posTaken ? result.pos / posTaken : 0;
const negWeight = negTaken ? result.neg / negTaken : 0;

// ---- the split ----------------------------------------------------------------------------------------------------------------------
const times = result.rows.map((r) => Date.parse(r.collected_at));
const newest = times.reduce((m, t) => (t > m ? t : m), 0); // not Math.max(...times): 180,000 arguments overflow the stack
const testStart = newest - testDays * 86_400_000;
const valStart = testStart - valDays * 86_400_000;
type Split = 'train' | 'val' | 'test' | 'test_new_subreddit';
const heldoutSub = (name: string) => fnv1a(name) % heldout === 0;
const splitOf = (r: Row, t: number): Split =>
  heldoutSub(r.subreddit) ? 'test_new_subreddit' : t >= testStart ? 'test' : t >= valStart ? 'val' : 'train';

const withSplit = result.rows.map((r, i) => ({ r, split: splitOf(r, times[i]!) }));
const trainHashes = new Set(withSplit.filter((x) => x.split === 'train').map((x) => x.r.text_hash));
let leaked = 0;
const kept = withSplit.filter((x) => {
  if (x.split !== 'train' && trainHashes.has(x.r.text_hash)) {
    leaked++;
    return false;
  }
  return true;
});

const lines = kept.map(({ r, split }) =>
  JSON.stringify({
    id: Number(r.id),
    comment_id: Number(r.comment_id),
    post_id: Number(r.post_id),
    split,
    subreddit: r.subreddit,
    post_title: r.post_title,
    post_body: r.post_body,
    comment: r.comment,
    chars: r.chars,
    published_at: r.published_at,
    collected_at: r.collected_at,
    text_hash: r.text_hash,
    // what stage 1 decided, and what became of the comment
    passed1: isPassed(r),
    kept: KEPT.includes(r.state),
    state: r.state,
    relevant: r.relevant,
    score_1: r.score_1,
    importance: r.importance,
    model_1: r.model_1,
    prompt_1: r.prompt_1,
    // the comment's post: its verdict is known when the comment is judged (posts go first)
    post_state: r.post_state,
    post_score_1: r.post_score_1,
    weight: isPassed(r) ? posWeight : negWeight,
  }),
);

const count = (pred: (x: (typeof kept)[number]) => boolean) => kept.filter(pred).length;
const perSplit = Object.fromEntries(
  (['train', 'val', 'test', 'test_new_subreddit'] as Split[]).map((s) => [
    s,
    {
      rows: count((x) => x.split === s),
      passed: count((x) => x.split === s && isPassed(x.r)),
      kept: count((x) => x.split === s && KEPT.includes(x.r.state)),
      labelled_by_deepseek: count((x) => x.split === s && (x.r.model_1 ?? '').startsWith('deepseek')),
    },
  ]),
);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, lines.join('\n') + '\n');
writeFileSync(
  `${outPath}.manifest.json`,
  JSON.stringify(
    {
      made_at: new Date().toISOString(),
      since,
      days,
      population: `comments judged by a model since ${since}, minus a short comment (< ${RULE_CHARS} characters) under a post stage 1 rejected`,
      total_passed: result.pos,
      total_rejected: result.neg,
      every_kth_passed: result.kPos,
      every_kth_rejected: result.kNeg,
      weight_passed: posWeight,
      weight_rejected: negWeight,
      rows_taken: result.rows.length,
      rows_written: kept.length,
      dropped_text_in_train: leaked,
      split_rule: {
        test_new_subreddit: `fnv1a(subreddit) % ${heldout} === 0`,
        test: `collected_at >= ${new Date(testStart).toISOString()}`,
        val: `collected_at >= ${new Date(valStart).toISOString()}`,
        train: 'the rest',
      },
      heldout_subreddits: [...new Set(kept.filter((x) => x.split === 'test_new_subreddit').map((x) => x.r.subreddit))]
        .length,
      per_split: perSplit,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `${kept.length} comments (${leaked} dropped: their text is in train) -> ${outPath} (${(statSync(outPath).size / 1e6).toFixed(0)} MB)\n` +
    `  population: ${result.pos.toLocaleString()} passed, ${result.neg.toLocaleString()} rejected; taken ${posTaken.toLocaleString()} (weight ${posWeight.toFixed(2)}) and ${negTaken.toLocaleString()} (weight ${negWeight.toFixed(2)})\n` +
    `  ${JSON.stringify(perSplit)}`,
);
await sql.end();

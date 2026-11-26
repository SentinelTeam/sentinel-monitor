// Does a lower reasoning effort cut stage 1's output tokens without changing its verdicts? Run:  pnpm tsx analyze/experiments/stage1-effort.ts
// Reads Reddit comments stage 1 already judged (DeepSeek), asks the SAME prompt in the SAME batches at each effort, and compares with the
// stored verdict. Numbers only are printed; per-item results go to analyze/experiments/data/ (git-ignored). Spends real money: capped.
import { writeFileSync, mkdirSync } from 'node:fs';
import { client as sql } from '../../store/db';
import { MODELS, LIMITS } from '../config';
import { loadItems } from '../items';
import { callJson, type Effort } from '../lib/openrouter';
import { Answer, batchGroups, groupItems, render, triageSystem } from '../lib/triage';

const RANDOM_N = 250;
const PASSES_N = 100;
const EFFORTS: Effort[] = ['low', 'minimal'];
const CAP_USD = 1.0;
const PASS = 5;

const random = await sql<{ id: string; s: number; r: boolean }[]>`
  SELECT reddit_comment_id::text AS id, score_1 AS s, relevant AS r FROM analyzable_items
  WHERE kind = 'reddit_comment' AND model_1 LIKE 'deepseek%' AND score_1 IS NOT NULL AND enqueued_at > now() - interval '8 hours'
  ORDER BY random() LIMIT ${RANDOM_N}`;
const passes = await sql<{ id: string; s: number; r: boolean }[]>`
  SELECT reddit_comment_id::text AS id, score_1 AS s, relevant AS r FROM analyzable_items
  WHERE kind = 'reddit_comment' AND model_1 LIKE 'deepseek%' AND score_1 >= ${PASS} AND enqueued_at > now() - interval '4 days'
  ORDER BY random() LIMIT ${PASSES_N}`;
const stored = new Map<number, { s: number; r: boolean; pass: boolean }>();
for (const x of [...random, ...passes]) stored.set(Number(x.id), { s: x.s, r: x.r, pass: x.s >= PASS });
const isPassRow = new Set(passes.map((p) => Number(p.id)));
console.log(`sample: ${random.length} random + ${passes.length} stored passes = ${stored.size} comments`);

const items = await loadItems('reddit_comment', [...stored.keys()]);
console.log(`loaded ${items.length} with text`);
const system = triageSystem('reddit_comment');
const batches = batchGroups(groupItems(items), LIMITS.triageBatch);
console.log(`${batches.length} batches per effort`);

type Row = { key: string; id: number; score: number; relevant: boolean };
const out: Record<string, { rows: Row[]; outTok: number; inTok: number; usd: number; calls: number; failed: number }> = {};
let total = 0;

for (const effort of EFFORTS) {
  const res = { rows: [] as Row[], outTok: 0, inTok: 0, usd: 0, calls: 0, failed: 0 };
  out[effort] = res;
  for (const batch of batches) {
    if (total > CAP_USD) {
      console.log(`cap of $${CAP_USD} reached, stopping`);
      break;
    }
    try {
      const answer = await callJson({
        model: MODELS.triage,
        effort,
        system,
        user: render(batch),
        schema: Answer,
        schemaName: 'triage_labels',
        answerTries: 1,
        onUsage: (u) => {
          res.usd += u.costUsd;
          res.inTok += u.inputTokens;
          res.outTok += u.outputTokens;
          res.calls += 1;
          total += u.costUsd;
        },
      });
      const byKey = new Map(items.map((i) => [i.key, i]));
      for (const l of answer.labels) {
        const it = byKey.get(l.id);
        if (it) res.rows.push({ key: l.id, id: Number(String(it.id)), score: l.score, relevant: l.relevant });
      }
    } catch (e) {
      res.failed += 1;
      console.log(`  ${effort}: a batch failed: ${String(e).slice(0, 120)}`);
    }
  }
  console.log(`${effort}: ${res.rows.length} items, ${res.calls} calls, $${res.usd.toFixed(4)}`);
}

// Compare with the stored verdict (made in production at effort 'low').
const summary = (effort: string) => {
  const r = out[effort]!;
  const n = r.rows.length || 1;
  let agreePass = 0,
    flipUp = 0,
    flipDown = 0,
    storedPass = 0,
    keptPass = 0,
    within1 = 0,
    exact = 0,
    relAgree = 0,
    cmp = 0;
  for (const row of r.rows) {
    const st = stored.get(row.id);
    if (!st) continue;
    cmp += 1;
    const pass = row.score >= PASS;
    if (pass === st.pass) agreePass += 1;
    else if (pass) flipUp += 1;
    else flipDown += 1;
    if (st.pass) {
      storedPass += 1;
      if (pass) keptPass += 1;
    }
    if (Math.abs(row.score - st.s) <= 1) within1 += 1;
    if (row.score === st.s) exact += 1;
    if (row.relevant === st.r) relAgree += 1;
  }
  const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
  return {
    effort,
    items: r.rows.length,
    outTokPerItem: +(r.outTok / n).toFixed(1),
    inTokPerItem: +(r.inTok / n).toFixed(1),
    usdPerItem: +(r.usd / n).toFixed(6),
    passAgree: pct(agreePass, cmp),
    storedPassesKept: `${keptPass}/${storedPass}`,
    newPassesNotStored: flipUp,
    passesLost: flipDown,
    scoreExact: pct(exact, cmp),
    scoreWithin1: pct(within1, cmp),
    relevantAgree: pct(relAgree, cmp),
    passRate: pct(
      r.rows.filter((x) => x.score >= PASS).length,
      n,
    ),
  };
};
console.table(EFFORTS.map(summary));
const randOnly = (effort: string) => {
  const r = out[effort]!.rows.filter((x) => !isPassRow.has(x.id));
  const sp = r.filter((x) => stored.get(x.id)!.pass).length;
  return `${effort}: random sample ${r.length}, passes now ${r.filter((x) => x.score >= PASS).length}, stored passes in it ${sp}`;
};
for (const e of EFFORTS) console.log(randOnly(e));
console.log(`total spent: $${total.toFixed(4)}`);

mkdirSync('analyze/experiments/data', { recursive: true });
writeFileSync('analyze/experiments/data/stage1-effort-result.json', JSON.stringify({ out, stored: [...stored] }));
await sql.end();

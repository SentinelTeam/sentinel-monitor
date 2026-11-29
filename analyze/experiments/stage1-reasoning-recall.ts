// Stage 1 with and without DeepSeek's reasoning. Run:  pnpm tsx analyze/experiments/stage1-reasoning.ts
// Same sample and batches as stage1-effort.ts (Reddit comments stage 1 already judged), the SAME prompt and schema, three arms:
//   on      reasoning effort 'low' (what production sends)
//   off     reasoning { enabled: false }
//   on2     'on' again, to show how much two identical runs differ (noise)
// Compares each arm's verdicts with the stored ones and counts tokens, reasoning tokens and cost. Spends real money: capped.
import { writeFileSync, mkdirSync } from 'node:fs';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { MODELS, LIMITS } from '../config';
import { loadItems } from '../items';
import { Answer, batchGroups, groupItems, render, triageSystem } from '../lib/triage';
import { routeFor } from '../lib/routing';

const RANDOM_N = 140;
const PASSES_N = 110;
const CAP_USD = 1.5;
const PASS = 5;

// RECALL version: every item here already passed stage 1 and was judged by stage 2, so its importance is known.
// "highs" = importance >= 6 (what stage 1 must not lose), "lows" = importance <= 3 (what stage 2 wasted money on).
const lows = await sql<{ id: string; s: number; r: boolean; imp: number }[]>`
  SELECT reddit_comment_id::text AS id, score_1 AS s, relevant AS r, importance AS imp FROM analyzable_items
  WHERE kind = 'reddit_comment' AND model_1 LIKE 'deepseek%' AND importance <= 3 AND enqueued_at > now() - interval '14 days'
  ORDER BY random() LIMIT ${RANDOM_N}`;
const passes = await sql<{ id: string; s: number; r: boolean; imp: number }[]>`
  SELECT reddit_comment_id::text AS id, score_1 AS s, relevant AS r, importance AS imp FROM analyzable_items
  WHERE kind = 'reddit_comment' AND model_1 LIKE 'deepseek%' AND importance >= 6 AND enqueued_at > now() - interval '14 days'
  ORDER BY random() LIMIT ${PASSES_N}`;
const stored = new Map<number, { s: number; r: boolean; pass: boolean }>();
const importance = new Map<number, number>();
for (const x of [...lows, ...passes]) {
  stored.set(Number(x.id), { s: x.s, r: x.r, pass: x.s >= PASS });
  importance.set(Number(x.id), x.imp);
}
const items = await loadItems('reddit_comment', [...stored.keys()]);
const system = triageSystem('reddit_comment');
const batches = batchGroups(groupItems(items), LIMITS.triageBatch);
console.log(`sample: ${stored.size} comments, ${items.length} loaded, ${batches.length} batches per arm`);

const schema = z.toJSONSchema(Answer, { target: 'draft-7', io: 'output' });
const ARMS: Record<string, unknown> = { on: { effort: 'low' }, off: { enabled: false }, on2: { effort: 'low' } };

type Row = { id: number; score: number; relevant: boolean };
const out: Record<
  string,
  { rows: Row[]; outTok: number; reasonTok: number; inTok: number; usd: number; calls: number; failed: number }
> = {};
let total = 0;

async function ask(reasoning: unknown, user: string) {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODELS.triage,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'triage_labels', strict: true, schema } },
      reasoning,
      provider: routeFor(MODELS.triage),
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the provider's raw answer, read field by field by the caller
  const d: any = await res.json();
  if (!res.ok || d.error) throw new Error(`${res.status} ${d.error?.message ?? ''}`);
  return d;
}

const all = new Map(items.map((i) => [i.key, i]));
for (const arm of Object.keys(ARMS))
  out[arm] = { rows: [], outTok: 0, reasonTok: 0, inTok: 0, usd: 0, calls: 0, failed: 0 };

// Every (arm, batch) call goes through one pool, so the three arms run at the same time.
const CONCURRENCY = 14;
const jobs = Object.keys(ARMS).flatMap((arm) => batches.map((batch) => ({ arm, batch })));
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { arm, batch } = jobs[next++]!;
    const res = out[arm]!;
    if (total > CAP_USD) {
      res.failed += 1;
      continue;
    }
    try {
      const d = await ask(ARMS[arm], render(batch));
      const u = d.usage ?? {};
      res.usd += u.cost ?? 0;
      total += u.cost ?? 0;
      res.inTok += u.prompt_tokens ?? 0;
      res.outTok += u.completion_tokens ?? 0;
      res.reasonTok += u.completion_tokens_details?.reasoning_tokens ?? 0;
      res.calls += 1;
      const parsed = Answer.parse(JSON.parse(d.choices[0].message.content));
      for (const l of parsed.labels) {
        const it = all.get(l.id);
        if (it) res.rows.push({ id: Number(String(it.id)), score: l.score, relevant: l.relevant });
      }
    } catch (e) {
      res.failed += 1;
      console.log(`  ${arm}: a batch failed: ${String(e).slice(0, 140)}`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
for (const arm of Object.keys(ARMS))
  console.log(`${arm}: ${out[arm]!.rows.length} items, ${out[arm]!.calls} calls, $${out[arm]!.usd.toFixed(4)}`);

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const summary = (arm: string) => {
  const r = out[arm]!;
  const n = r.rows.length || 1;
  let agree = 0,
    up = 0,
    down = 0,
    sp = 0,
    kept = 0,
    w1 = 0,
    cmp = 0;
  for (const row of r.rows) {
    const st = stored.get(row.id);
    if (!st) continue;
    cmp++;
    const pass = row.score >= PASS;
    if (pass === st.pass) agree++;
    else if (pass) up++;
    else down++;
    if (st.pass) {
      sp++;
      if (pass) kept++;
    }
    if (Math.abs(row.score - st.s) <= 1) w1++;
  }
  return {
    arm,
    items: r.rows.length,
    failedBatches: r.failed,
    outPerItem: +(r.outTok / n).toFixed(1),
    reasoningPerItem: +(r.reasonTok / n).toFixed(1),
    usdPerItem: +(r.usd / n).toFixed(6),
    passAgree: pct(agree, cmp),
    storedPassesKept: `${kept}/${sp}`,
    newPasses: up,
    passesLost: down,
    scoreWithin1: pct(w1, cmp),
    passRate: pct(r.rows.filter((x) => x.score >= PASS).length, n),
  };
};
console.table(Object.keys(ARMS).map(summary));
// The point of this version: of the comments stage 2 rated valuable, how many does each arm still pass? Of the ones it rated 1-3
// (wasted stage 2 calls), how many does each arm now reject?
const recall = Object.keys(ARMS).map((arm) => {
  const rows = out[arm]!.rows;
  const at = (min: number) => rows.filter((r) => (importance.get(r.id) ?? 0) >= min);
  const passed = (a: Row[]) => a.filter((r) => r.score >= PASS).length;
  const lowRows = rows.filter((r) => (importance.get(r.id) ?? 99) <= 3);
  return {
    arm,
    'imp>=6 passed': `${passed(at(6))}/${at(6).length}`,
    'imp>=8 passed': `${passed(at(8))}/${at(8).length}`,
    'imp<=3 rejected': `${lowRows.length - passed(lowRows)}/${lowRows.length}`,
  };
});
console.table(recall);
console.log(`total spent: $${total.toFixed(4)}`);
mkdirSync('analyze/experiments/data', { recursive: true });
writeFileSync(
  'analyze/experiments/data/stage1-reasoning-recall-result.json',
  JSON.stringify({ out, stored: [...stored] }),
);
await sql.end();

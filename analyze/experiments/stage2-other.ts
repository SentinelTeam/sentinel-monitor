// What does stage 2 make of the items that only the stage 1 prompt triage.v2 lets through with no topic desk (issue 13)? Run after
// stage1-other.ts, which leaves its result in analyze/experiments/data/:   pnpm tsx analyze/experiments/stage2-other.ts
// Takes the items stage 1 had rejected that triage.v2 passed, in at least one of its two runs, with no desk or only countries, and
// gives each to stage 2 as production does (one item per call, the production prompt and model), TWICE. An item is kept at importance
// PIPELINE.stage2Pass and is sure of a place in the report at PIPELINE.reportPass.bar. Reads the database, writes nothing to it.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, PIPELINE, TOPIC_SCOPES } from '../config';
import { loadItems, type Item, type ItemKind } from '../items';
import { callJson } from '../lib/openrouter';
import { render, reviewSystem } from '../steps/stage2';

const REPEATS = 2;
const Answer = z.strictObject({
  reviews: z.array(
    z.strictObject({ id: z.string(), summary: z.string(), importance: z.number().int().min(1).max(10), reason: z.string(), old_news: z.boolean() }),
  ),
});
interface Row { key: string; score: number; relevant: boolean; scopes: string[] }
const result = JSON.parse(readFileSync('analyze/experiments/data/stage1-other-result.json', 'utf8')) as {
  runs: { prompt: string; rows: Row[] }[];
  stored: [string, { kind: ItemKind; group: string; title: string }][];
};
const stored = new Map(result.stored);
const picked = new Map<string, Row>(); // by item key: the first v2 verdict that passed it with no topic desk
for (const run of result.runs.filter((r) => r.prompt === 'triage.v2'))
  for (const r of run.rows)
    if (stored.get(r.key)!.group === 'rejected' && r.relevant && r.score >= PIPELINE.stage1Pass && !r.scopes.some((s) => s in TOPIC_SCOPES) && !picked.has(r.key))
      picked.set(r.key, r);

const items: Item[] = [];
for (const kind of new Set([...picked.keys()].map((k) => stored.get(k)!.kind))) {
  const ids = [...picked.keys()].filter((k) => stored.get(k)!.kind === kind).map((k) => Number(k.slice(1)));
  items.push(...(await loadItems(kind, ids)));
}
console.log(`${items.length} items, ${REPEATS} calls each`);

let usd = 0;
// One call at a time: the provider holds credit for every call in flight, and refuses them all when the account is low.
const out: { item: Item; answers: (z.infer<typeof Answer>['reviews'][number] | null)[] }[] = [];
for (const item of items) {
  {
    const answers = [];
    for (let n = 0; n < REPEATS; n++)
      answers.push(
        await (async () => {
        try {
          const a = await callJson({
            model: MODELS.review, effort: EFFORT.review, system: reviewSystem(item.kind), user: render([item]),
            schema: Answer, schemaName: 'item_review', answerTries: 2,
            onUsage: (u) => { usd += u.costUsd; },
          });
          return a.reviews.find((r) => r.id === item.key) ?? null;
        } catch (e) {
          console.log(`  ${item.key}: ${String(e).slice(0, 120)}`);
          return null;
        }
        })(),
      );
    out.push({ item, answers });
  }
}
const imp = (o: (typeof out)[number]) => o.answers.map((a) => a?.importance ?? 0);
out.sort((a, b) => Math.max(...imp(b)) - Math.max(...imp(a)));
for (const o of out) {
  const s1 = picked.get(o.item.key)!;
  console.log(
    `${imp(o).join('/')}  ${o.item.kind.slice(0, 6)} s1 ${s1.score} [${s1.scopes.join(', ') || 'no desk'}] text ${o.item.text.length} chars${o.answers.some((a) => a?.old_news) ? ' OLD' : ''} | ${stored.get(o.item.key)!.title.slice(0, 90)} | ${o.answers[0]?.reason ?? ''}`,
  );
}
const count = (bar: number, all: boolean) => out.filter((o) => (all ? imp(o).every((i) => i >= bar) : imp(o).some((i) => i >= bar))).length;
console.log(`\nkept (>= ${PIPELINE.stage2Pass}): ${count(PIPELINE.stage2Pass, true)} in both calls, ${count(PIPELINE.stage2Pass, false)} in at least one, of ${out.length}`);
console.log(`in the report for sure (>= ${PIPELINE.reportPass.bar}): ${count(PIPELINE.reportPass.bar, true)} in both calls, ${count(PIPELINE.reportPass.bar, false)} in at least one`);
console.log(`spent: $${usd.toFixed(4)} (0 when the provider did not report a cost)`);
await sql.end();

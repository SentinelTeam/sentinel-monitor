// What does the stage 1 prompt triage.v2 let through that triage.v1 does not (issue 13: a stronger "Other" section)? Run:
//   pnpm tsx analyze/experiments/stage1-other.ts
// v2 adds "a major development that fits none of those subjects" to what counts as relevant, and says that a relevant item with no
// desk goes to the report's Other section. Both prompts judge the same items in the same batches, each TWICE (two identical runs
// differ, and a difference between the prompts means nothing unless it is larger than that).
// The sample is items stage 1 already judged with v1, of three kinds (no Reddit comments: they are judged under their post), in three groups:
//   rejected  judged not relevant: drawn at random, so the share v2 passes is the share of all rejected items it would send to stage 2
//   kept      stage 2 importance >= 6: what stage 1 must not lose
//   low       relevant, stage 2 importance <= 3: what should not start scoring higher
// Reads the database, writes nothing to it. Per-item results go to analyze/experiments/data/ (git-ignored). Spends real money: capped.
import { writeFileSync, mkdirSync } from 'node:fs';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { MODELS, LIMITS, PIPELINE, EFFORT, TOPIC_SCOPES, isValidScope } from '../config';
import { ARC_COLUMN, loadItems, loadPrompt, type Item, type ItemKind } from '../items';
import { Answer, batchGroups, groupItems, render } from '../lib/triage';
import { routeFor } from '../lib/routing';

const CAP_USD = 1.0;
const PASS = PIPELINE.stage1Pass;
const DAYS = 7;
const REPEATS = 2;
const CONCURRENCY = 60;
const OLD = 'triage.v1';
const NEW = 'triage.v2';
type Group = 'rejected' | 'kept' | 'low';
const QUOTA: Partial<Record<ItemKind, Record<Group, number>>> = {
  news_article: { rejected: 500, kept: 150, low: 100 },
  tweet: { rejected: 300, kept: 100, low: 60 },
  reddit_post: { rejected: 200, kept: 50, low: 40 },
};

interface Stored {
  kind: ItemKind;
  group: Group;
  score: number;
  importance: number | null;
  title: string;
}

// ---- the sample -------------------------------------------------------------------------------------------------------------
const stored = new Map<string, Stored>(); // by item key
const items: Item[] = [];
const rejectedPerDay: Partial<Record<ItemKind, number>> = {};
for (const [kind, quota] of Object.entries(QUOTA) as [ItemKind, Record<Group, number>][]) {
  const col = sql(ARC_COLUMN[kind]);
  const base = sql`kind = ${kind} AND prompt_1 = ${OLD} AND score_1 IS NOT NULL AND enqueued_at > now() - make_interval(days => ${DAYS})`;
  const pick = (where: ReturnType<typeof sql>, n: number) =>
    sql<{ id: string; s: number; imp: number | null }[]>`
      SELECT ${col}::text AS id, score_1 AS s, importance AS imp FROM analyzable_items
      WHERE ${base} AND ${where} ORDER BY random() LIMIT ${n}`;
  const [rejected, kept, low, [count]] = await Promise.all([
    pick(sql`relevant = false`, quota.rejected),
    pick(sql`relevant AND importance >= 6`, quota.kept),
    pick(sql`relevant AND importance <= 3`, quota.low),
    sql<{ n: number }[]>`SELECT count(*)::int AS n FROM analyzable_items WHERE ${base} AND relevant = false`,
  ]);
  rejectedPerDay[kind] = count!.n / DAYS;
  const picked: Record<Group, { id: string; s: number; imp: number | null }[]> = { rejected, kept, low };
  const byId = new Map<number, Omit<Stored, 'title'>>();
  for (const group of ['rejected', 'kept', 'low'] as Group[])
    for (const r of picked[group]) byId.set(Number(r.id), { kind, group, score: r.s, importance: r.imp });
  const loaded = await loadItems(kind, [...byId.keys()]);
  for (const it of loaded) {
    stored.set(it.key, { ...byId.get(Number(String(it.id)))!, title: (it.title ?? it.text).replace(/\s+/g, ' ').slice(0, 110) });
    items.push(it);
  }
  console.log(`${kind}: ${loaded.length} items (rejected ${rejected.length}, kept ${kept.length}, low ${low.length})`);
}
// A batch is of one kind, as in production.
const batches = (Object.keys(QUOTA) as ItemKind[]).flatMap((kind) =>
  batchGroups(groupItems(items.filter((i) => i.kind === kind)), LIMITS.triageBatch),
);
console.log(`sample: ${items.length} items, ${batches.length} batches per run`);

// ---- the two prompts --------------------------------------------------------------------------------------------------------
const desks = Object.entries(TOPIC_SCOPES)
  .map(([k, v]) => `  - ${k}: ${v}`)
  .join('\n');
const SYSTEM: Record<string, string> = Object.fromEntries([OLD, NEW].map((p) => [p, loadPrompt(p, { TOPIC_SCOPES: desks })]));
const schema = z.toJSONSchema(Answer, { target: 'draft-7', io: 'output' });

async function ask(system: string, user: string) {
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
      reasoning: { effort: EFFORT.triage },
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

interface Row {
  key: string;
  score: number;
  relevant: boolean;
  scopes: string[]; // the valid ones, as production keeps them
  reason: string;
}
interface Run {
  prompt: string;
  rows: Row[];
  usd: number;
  calls: number;
  failed: number;
}
const runs: Run[] = [OLD, NEW].flatMap((prompt) =>
  Array.from({ length: REPEATS }, () => ({ prompt, rows: [], usd: 0, calls: 0, failed: 0 })),
);
let total = 0;
const jobs = runs.flatMap((run) => batches.map((batch) => ({ run, batch })));
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { run, batch } = jobs[next++]!;
    if (total > CAP_USD) {
      run.failed += 1;
      continue;
    }
    const wanted = new Set(batch.flatMap((g) => g.items.map((i) => i.key)));
    // One retry: a bad answer once in a while is the provider's, and a lost batch would unbalance the two prompts.
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const d = await ask(SYSTEM[run.prompt]!, render(batch));
        run.usd += d.usage?.cost ?? 0;
        total += d.usage?.cost ?? 0;
        run.calls += 1;
        const parsed = Answer.parse(JSON.parse(d.choices[0].message.content));
        for (const l of parsed.labels)
          if (wanted.has(l.id))
            run.rows.push({
              key: l.id,
              score: l.score,
              relevant: l.relevant,
              scopes: l.relevant ? [...new Set(l.scopes.filter(isValidScope))] : [],
              reason: l.reason,
            });
        break;
      } catch (e) {
        if (attempt === 2) {
          run.failed += 1;
          console.log(`  ${run.prompt}: a batch failed twice: ${String(e).slice(0, 140)}`);
        }
      }
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// ---- the numbers ------------------------------------------------------------------------------------------------------------
// Production sends an item to stage 2 when it is relevant and its score is at the pass mark.
const pass = (r: Row) => r.relevant && r.score >= PASS;
const noDesk = (r: Row) => r.scopes.length === 0; // what the report lists under Other
const noTopic = (r: Row) => !r.scopes.some((s) => s in TOPIC_SCOPES); // no desk, or only countries
const frac = (a: number, b: number) => `${a}/${b} ${b ? ((100 * a) / b).toFixed(1) : '-'}%`;
console.table(
  runs.map((run, i) => {
    const of = (g: Group) => run.rows.filter((r) => stored.get(r.key)!.group === g);
    const passed = run.rows.filter(pass);
    return {
      run: `${run.prompt} #${(i % REPEATS) + 1}`,
      items: run.rows.length,
      failed: run.failed,
      'rejected now passed': frac(of('rejected').filter(pass).length, of('rejected').length),
      'kept still passed': frac(of('kept').filter(pass).length, of('kept').length),
      'low passed': frac(of('low').filter(pass).length, of('low').length),
      'passed, no desk': passed.filter(noDesk).length,
      'passed, only countries': passed.filter((r) => noTopic(r) && !noDesk(r)).length,
      usd: +run.usd.toFixed(3),
    };
  }),
);

const byPrompt = (p: string) => runs.filter((r) => r.prompt === p).map((r) => new Map(r.rows.map((x) => [x.key, x])));
const [old1, old2] = byPrompt(OLD);
const [new1, new2] = byPrompt(NEW);
const all = [old1!, old2!, new1!, new2!];
const answered = [...stored.keys()].filter((k) => all.every((m) => m.has(k)));
const line = (k: string, r: Row) => {
  const s = stored.get(k)!;
  return ` ${s.kind.slice(0, 6)} v1 stored ${s.score}${s.importance === null ? '' : ` imp ${s.importance}`} → ${r.score} [${r.scopes.join(', ') || 'no desk'}] ${s.title} | ${r.reason}`;
};

// Per kind: of the rejected sample, the share each prompt passes in both of its runs; scaled to the items rejected per day.
console.log('\nrejected items that now go to stage 2 (passed in both runs of a prompt), and what that is per day:');
console.table(
  (Object.keys(QUOTA) as ItemKind[]).map((kind) => {
    const keys = answered.filter((k) => stored.get(k)!.kind === kind && stored.get(k)!.group === 'rejected');
    const both = (a: Map<string, Row>, b: Map<string, Row>) => keys.filter((k) => pass(a.get(k)!) && pass(b.get(k)!)).length;
    const o = both(old1!, old2!);
    const n = both(new1!, new2!);
    const perDay = rejectedPerDay[kind]!;
    return {
      kind,
      sample: keys.length,
      [OLD]: o,
      [NEW]: n,
      'rejected per day': Math.round(perDay),
      'extra to stage 2 per day': keys.length ? Math.round(((n - o) / keys.length) * perDay) : 0,
    };
  }),
);

const newly = answered.filter((k) => pass(new1!.get(k)!) && pass(new2!.get(k)!) && !pass(old1!.get(k)!) && !pass(old2!.get(k)!));
console.log(`\npassed by ${NEW} in both runs and by ${OLD} in neither: ${newly.length}`);
for (const k of newly.sort((a, b) => new1!.get(b)!.score - new1!.get(a)!.score)) console.log(line(k, new1!.get(k)!));
const lost = answered.filter((k) => !pass(new1!.get(k)!) && !pass(new2!.get(k)!) && pass(old1!.get(k)!) && pass(old2!.get(k)!));
console.log(`\npassed by ${OLD} in both runs and by ${NEW} in neither: ${lost.length}`);
for (const k of lost) console.log(line(k, new1!.get(k)!));
// Did items that had a topic desk lose it? (v2 says "do not force it into a desk".)
const undesked = answered.filter(
  (k) => pass(old1!.get(k)!) && pass(new1!.get(k)!) && pass(new2!.get(k)!) && !noTopic(old1!.get(k)!) && !noTopic(old2!.get(k)!) && noTopic(new1!.get(k)!) && noTopic(new2!.get(k)!),
);
console.log(`\nhad a topic desk in both ${OLD} runs, none in both ${NEW} runs: ${undesked.length}`);
for (const k of undesked) console.log(line(k, new1!.get(k)!), `(was ${old1!.get(k)!.scopes.join(', ')})`);

console.log(`\ntotal spent: $${total.toFixed(4)}`);
mkdirSync('analyze/experiments/data', { recursive: true });
writeFileSync('analyze/experiments/data/stage1-other-result.json', JSON.stringify({ runs, stored: [...stored] }));
await sql.end();

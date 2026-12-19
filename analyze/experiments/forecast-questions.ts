// Can the monitor write good forecasting questions (GitHub issue 29)? A first trial, on one weekly report. Run:
//   pnpm tsx analyze/experiments/forecast-questions.ts            the top 5 storylines of the latest general weekly
//   pnpm tsx analyze/experiments/forecast-questions.ts --dry      only show the storylines it would use: no model, no money
//   options: --storylines 3   --week 2026-12-11 (the weekly that ends on that day)
//            --today 2026-10-16 (write as if it were that day: questions whose deadline has passed by now, to try the resolver on;
//                                the searches still see what happened since, so they are no good for forecasting)
//   pnpm tsx analyze/experiments/forecast-questions.ts --reverify <details.json>
//       verify a run's questions again (after a change to the verifier) and print the old verdict next to the new one;
//       writes verdicts.json next to the details file
// For each storyline: an agent drafts rough questions, an agent refines each one, a verifier judges it (analyze/forecast/questions.ts); and
// a baseline writes 2 questions in one call with no searching. It writes, under analyze/experiments/data/forecast-questions/ (git-ignored):
//   questions.md   every question, pipeline and baseline mixed and unmarked, to rate by hand
//   details.json   which is which, the verifier's verdicts, the drafts, the tool calls, the cost
// Reads the database and writes nothing to it. Spends real money (OpenRouter, Brave) with no cap: the spend is printed at the end and is
// NOT written to the llm_spend ledger. Needs OPENROUTER_API_KEY and BRAVE_KEY.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, PROMPTS, RESEARCH } from '../config';
import {
  type Deps,
  type Seed,
  type StorylineResult,
  type Verdict,
  forStoryline,
  passes,
  ratingSheet,
  verifyQuestion,
} from '../forecast/questions';
import { loadPrompt } from '../items';
import { callTools } from '../lib/openrouter';
import { newEvidence, researchTools } from '../research/tools';
import { WeeklyContent } from '../steps/weekly-schema';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const dry = process.argv.includes('--dry');
const count = Number(arg('storylines') ?? 5);
const week = arg('week');
const again = arg('reverify');
const model = process.env.MODEL_FORECAST ?? MODELS.research;
const TOOLS = ['search_items', 'web_search', 'read_item']; // of the research tools: the discussions are left out of this trial

const spent = { model: 0, tools: 0, calls: 0 };
const spentLine = () =>
  `spent $${(spent.model + spent.tools).toFixed(3)} (models $${spent.model.toFixed(3)} in ${spent.calls} calls, tools $${spent.tools.toFixed(3)})`;
const deps: Deps = {
  today: arg('today') ?? new Date().toISOString().slice(0, 10),
  log: console.log,
  prompts: {
    draft: loadPrompt(PROMPTS.forecastDraft),
    refine: loadPrompt(PROMPTS.forecastRefine),
    verify: loadPrompt(PROMPTS.forecastVerify),
    baseline: loadPrompt(PROMPTS.forecastBaseline),
  },
  turn: (o) =>
    callTools({
      ...o,
      model,
      effort: EFFORT.research,
      onUsage: (u) => {
        spent.model += u.costUsd;
        spent.calls++;
      },
    }),
  makeTools: (evidence) =>
    researchTools({
      evidence,
      days: RESEARCH.maxDays,
      onUsage: (u) => void (spent.tools += u.costUsd),
    }).filter((t) => TOOLS.includes(t.name)),
};
const needKeys = () => {
  for (const key of ['OPENROUTER_API_KEY', 'BRAVE_KEY'])
    if (!process.env[key]?.trim()) throw new Error(`${key} is not set`);
};

if (again) {
  needKeys();
  const old = JSON.parse(readFileSync(again, 'utf8')) as { results: StorylineResult[] };
  const show = (v?: Verdict) => (v ? `${v.meaningful}/${v.unambiguous}/${v.resolvable} ${v.probability}%` : 'none');
  const verdicts: Record<string, { before?: Verdict; after?: Verdict; kept: boolean; error?: string }> = {};
  for (const r of old.results) {
    const tools = deps.makeTools(newEvidence());
    for (const q of r.questions) {
      let after: Verdict | undefined;
      let error: string | undefined;
      try {
        after = await verifyQuestion(q, deps, tools);
      } catch (e) {
        error = (e as Error).message;
      }
      const kept = !!after && passes(after);
      verdicts[q.id] = { before: q.verdict, after, kept, error };
      console.log(`${q.id} ${q.origin.padEnd(8)} ${show(q.verdict)}  ->  ${show(after)}${kept ? '  PASS' : ''}`);
      console.log(`   ${q.title}\n   ${after?.reason ?? error}`);
    }
  }
  writeFileSync(resolve(dirname(again), 'verdicts.json'), JSON.stringify(verdicts, null, 2));
  console.log(spentLine());
  await sql.end();
  process.exit(0);
}

const rows = await sql<{ id: number; week_end: string; content: unknown }[]>`
  SELECT id::int, week_end::text, content FROM weekly_digests
  WHERE topic IS NULL AND (${week ?? null}::text IS NULL OR week_end::text = ${week ?? null})
  ORDER BY week_end DESC, id DESC LIMIT 1`;
if (!rows[0])
  throw new Error(week ? `there is no general weekly report ending on ${week}` : 'there is no weekly report');
const weekly = WeeklyContent.parse(rows[0].content);

// The storylines to use: the weekly's own top, in its order, then the highest severity of the rest.
const all = weekly.sections.flatMap((s) => s.storylines);
const top = weekly.top.flatMap((id) => all.filter((l) => l.id === id));
const rest = all.filter((l) => !weekly.top.includes(l.id)).sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0));
const seeds: Seed[] = [...top, ...rest].slice(0, count).map((l) => ({
  id: l.id,
  headline: l.headline,
  text: l.text,
  severity: l.severity,
  regions: l.regions,
  dates: l.dates,
}));

console.log(
  `weekly report ending ${weekly.weekEnd} (id ${rows[0].id}) · ${seeds.length} of ${all.length} storylines · model ${model}`,
);
for (const s of seeds) console.log(`  ${s.id} · severity ${s.severity ?? '?'} · ${s.headline}`);
if (dry) {
  await sql.end();
  process.exit(0);
}
needKeys();

const results: StorylineResult[] = [];
for (const seed of seeds) {
  console.log(`\n${seed.id} · ${seed.headline}`);
  const started = Date.now();
  const result = await forStoryline(seed, deps);
  results.push(result);
  const kept = result.questions.filter((q) => q.kept).length;
  console.log(
    `  ${result.questions.length} questions, ${kept} pass the verifier · ${Math.round((Date.now() - started) / 1000)} s · $${(spent.model + spent.tools).toFixed(2)} so far`,
  );
}

const dir = new URL(
  `./data/forecast-questions/${weekly.weekEnd}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}/`,
  import.meta.url,
);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('questions.md', dir), ratingSheet(results, weekly.weekEnd));
writeFileSync(
  new URL('details.json', dir),
  JSON.stringify(
    { weeklyId: rows[0].id, weekEnd: weekly.weekEnd, createdAt: new Date().toISOString(), model, spent, results },
    null,
    2,
  ),
);

const questions = results.flatMap((r) => r.questions);
for (const origin of ['pipeline', 'baseline'] as const) {
  const mine = questions.filter((q) => q.origin === origin);
  console.log(`${origin}: ${mine.length} questions, ${mine.filter((q) => q.kept).length} pass the verifier`);
}
const errors = results.flatMap((r) => r.errors);
if (errors.length) console.log(`${errors.length} steps failed (see details.json)`);
console.log(spentLine());
console.log(`written to ${dir.pathname}`);
await sql.end();

// Can the resolver settle our forecasting questions (GitHub issue 35)? A first trial, on questions whose deadline has passed. Run:
//   pnpm tsx analyze/experiments/resolve-questions.ts <details.json>              every question in that file whose deadline has passed
//   pnpm tsx analyze/experiments/resolve-questions.ts <details.json> --max 10     at most 10 of them, spread over the storylines
//   pnpm tsx analyze/experiments/resolve-questions.ts <details.json> --parallel 5 five questions at a time (3 unless given)
//   pnpm tsx analyze/experiments/resolve-questions.ts <details.json> --dry        only list the questions: no model, no money
// <details.json> is what analyze/experiments/forecast-questions.ts writes. To have questions with a past deadline, write them as of an
// earlier day:   pnpm tsx analyze/experiments/forecast-questions.ts --week 2026-10-16 --today 2026-10-16 --storylines 3
// For each question: three readers resolve it on their own and, when they do not agree, a stronger model decides
// (analyze/forecast/resolve.ts). It writes, next to the details file:
//   resolutions.md     each question with what every reader answered and why, and a line to mark the resolution right or wrong by hand
//   resolutions.json   the same, complete, with the cost
// Reads the database (the monitor's own items) and writes nothing to it. Spends real money (OpenRouter, Brave) with no cap: the spend is
// printed at the end and is NOT written to the llm_spend ledger. Needs OPENROUTER_API_KEY and BRAVE_KEY.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, PROMPTS, RESEARCH } from '../config';
import type { Question, StorylineResult, Turn } from '../forecast/questions';
import { type Reading, type Resolved, RESOLVE, openPageTool, resolveQuestion } from '../forecast/resolve';
import { loadPrompt } from '../items';
import { callTools } from '../lib/openrouter';
import { newEvidence, researchTools } from '../research/tools';

const file = process.argv[2];
if (!file || file.startsWith('--')) throw new Error('give the details.json of a run of forecast-questions.ts');
const at = process.argv.indexOf('--max');
const max = at > 0 ? Number(process.argv[at + 1]) : Infinity;
const dry = process.argv.includes('--dry');
const par = process.argv.indexOf('--parallel');
const parallel = par > 0 ? Number(process.argv[par + 1]) : 3;
const today = new Date().toISOString().slice(0, 10);
const model = MODELS.research;
const TOOLS = ['search_items', 'web_search', 'read_item']; // of the research tools; open_page is added to them

// The questions whose deadline has passed, taken in turn from each storyline so that a limit does not leave a storyline out.
const { results } = JSON.parse(readFileSync(file, 'utf8')) as { results: StorylineResult[] };
const perStoryline = results.map((r) => r.questions.filter((q) => q.deadline < today));
const questions: Question[] = [];
for (let i = 0; questions.length < max && perStoryline.some((list) => list[i]); i++)
  for (const list of perStoryline) if (list[i] && questions.length < max) questions.push(list[i]!);

console.log(`${questions.length} questions with a past deadline · readers ${model} · decider ${RESOLVE.decider}`);
for (const q of questions) console.log(`  ${q.id} · by ${q.deadline} · ${q.title}`);
if (dry || !questions.length) {
  await sql.end();
  process.exit(0);
}
for (const key of ['OPENROUTER_API_KEY', 'BRAVE_KEY'])
  if (!process.env[key]?.trim()) throw new Error(`${key} is not set`);

const spent = { readers: 0, decider: 0, tools: 0, calls: 0 };
const total = () => spent.readers + spent.decider + spent.tools;
const turnOf =
  (m: string, bucket: 'readers' | 'decider'): Turn =>
  (o) =>
    callTools({
      ...o,
      model: m,
      effort: bucket === 'decider' ? 'medium' : EFFORT.research,
      onUsage: (u) => {
        spent[bucket] += u.costUsd;
        spent.calls++;
      },
    });
const deps = {
  today,
  log: console.log,
  prompts: {
    reader: loadPrompt(PROMPTS.forecastResolve),
    second: loadPrompt(PROMPTS.forecastResolveB),
    decide: loadPrompt(PROMPTS.forecastResolveDecide),
  },
  reader: turnOf(model, 'readers'),
  decider: turnOf(RESOLVE.decider, 'decider'),
  makeTools: () => [
    ...researchTools({
      evidence: newEvidence(),
      days: RESEARCH.maxDays,
      onUsage: (u) => void (spent.tools += u.costUsd),
    }).filter((t) => TOOLS.includes(t.name)),
    openPageTool(),
  ],
};

// Several questions at a time (--parallel, 3 unless given). Each is three readers in parallel, and every reader searches the database:
// all ten at once made 12 of 30 readers fail on database and network timeouts.
const out: { question: Question; resolved?: Resolved; error?: string }[] = [];
const waiting = [...questions.entries()];
await Promise.all(
  Array.from({ length: parallel }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) out[next[0]] = await one(next[1]);
  }),
);
async function one(question: Question) {
  {
    const started = Date.now();
    try {
      const resolved = await resolveQuestion(question, { ...deps, log: undefined });
      console.log(
        `${question.id} · ${resolved.outcome}${resolved.agreed ? '' : ' (the readers did not agree)'} · ${Math.round((Date.now() - started) / 1000)} s · $${total().toFixed(2)} so far`,
      );
      return { question, resolved };
    } catch (e) {
      console.log(`${question.id} · failed: ${(e as Error).message}`);
      return { question, error: (e as Error).message };
    }
  }
}

// ── the sheet to check by hand ──────────────────────────────────────────────────────────────────────────────────────────
const SAYS = { yes: 'YES', no: 'NO', cant_tell: "CAN'T TELL" };
const readingLines = (name: string, r: Reading | { error: string }): string[] =>
  'error' in r
    ? [`**${name}:** gave no usable answer (${r.error})`, '']
    : [
        `**${name}: ${SAYS[r.outcome]}**`,
        '',
        r.explanation,
        '',
        ...r.evidence.map((e) => `- ${e.url} (${e.date ?? 'no date'}): "${e.quote}"`),
        r.evidence.length ? '' : '- no evidence given\n',
        `*Where it could be wrong:* ${r.weaknesses}`,
        '',
        `*Searches:* ${r.searches.join(' · ') || 'none'}`,
        '',
      ];
const sheet = [
  `# Resolutions to check (${today})`,
  '',
  'For each question: is the outcome right? Mark one box, and write what it should have been when it is wrong.',
  '',
  ...out.flatMap(({ question: q, resolved, error }, i) => [
    `## ${i + 1}. ${q.title}`,
    '',
    `Window: ${q.start} to ${q.deadline} · id ${q.id}`,
    '',
    `Rule: ${q.resolution}`,
    '',
    ...(resolved
      ? [
          `### Outcome: ${SAYS[resolved.outcome]}${resolved.agreed ? ' (all three readers agree)' : ' (the readers did not agree: the stronger model decided)'}`,
          '',
          '- [ ] right   - [ ] wrong, it should be: ',
          '',
          ...(resolved.decision ? readingLines('The decision', resolved.decision) : []),
          ...resolved.readings.flatMap((r, n) =>
            readingLines(`Reader ${n + 1}${n === resolved.readings.length - 1 ? ' (second prompt)' : ''}`, r),
          ),
        ]
      : [`### It failed: ${error}`, '']),
  ]),
].join('\n');
const dir = dirname(resolve(file));
writeFileSync(resolve(dir, 'resolutions.md'), sheet);
writeFileSync(
  resolve(dir, 'resolutions.json'),
  JSON.stringify(
    { createdAt: new Date().toISOString(), readers: model, decider: RESOLVE.decider, spent, out },
    null,
    2,
  ),
);

const done = out.flatMap((o) => (o.resolved ? [o.resolved] : []));
const count = (f: (r: Resolved) => boolean) => done.filter(f).length;
console.log(
  `\n${done.length} resolved: ${count((r) => r.outcome === 'yes')} yes, ${count((r) => r.outcome === 'no')} no, ${count((r) => r.outcome === 'cant_tell')} can't tell · the readers agreed on ${count((r) => r.agreed)}`,
);
console.log(
  `spent $${total().toFixed(2)} (readers $${spent.readers.toFixed(2)}, decider $${spent.decider.toFixed(2)}, tools $${spent.tools.toFixed(2)}, ${spent.calls} model calls)`,
);
console.log(`written to ${dir}`);
await sql.end();

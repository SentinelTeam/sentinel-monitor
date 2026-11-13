// The gold questions: run deep research on each question of a file, one after the other, and print a score table (research, not part of the
// pipeline). Costs real money: it refuses to start unless the total of the caps is within --budget. READ ONLY on the database; nothing is
// written to the ledger or to research_runs.
//   pnpm tsx analyze/experiments/research-gold.ts --budget 0.50 [--file analyze/experiments/research/gold.json] [--only id,id] [--out results.json]
//   pnpm tsx analyze/experiments/research-gold.ts --dry      lists what would run and the most it could cost, calls nothing
// The file is a list of { id, question, days?, capUsd?, expectIds?, notes? }: see analyze/experiments/research/README.md. What it reports per
// question: the cost and time, how much of the report is cited, citations the model invented (taken out), and, when expectIds are given, how
// many of those items the run found and cited. Whether the report is RIGHT still needs a person: read the reports, they are in --out.
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { MODELS, RESEARCH } from '../config';
import { type Score, scoreRun } from '../research/score';
import { trial } from './research-common';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const Gold = z.array(
  z.strictObject({
    id: z.string().min(1),
    question: z.string().min(RESEARCH.minChars),
    days: z.number().int().min(1).max(RESEARCH.maxDays).default(RESEARCH.defaultDays),
    capUsd: z.number().positive().default(RESEARCH.defaultCap),
    expectIds: z.array(z.number().int()).optional(),
    notes: z.string().optional(),
  }),
);

const file = arg('file') ?? 'analyze/experiments/research/gold.json';
const only = arg('only')?.split(',');
const questions = Gold.parse(JSON.parse(readFileSync(file, 'utf8'))).filter((q) => !only || only.includes(q.id));
const worst = questions.reduce((s, q) => s + q.capUsd, 0);
console.log(
  `${questions.length} questions from ${file}; the most it can cost: $${worst.toFixed(2)} (main ${MODELS.research}, searcher ${MODELS.researchSearch})`,
);
if (process.argv.includes('--dry')) {
  for (const q of questions)
    console.log(
      `  ${q.id}: cap $${q.capUsd}, ${q.days} days${q.expectIds ? `, ${q.expectIds.length} expected items` : ''}  ${q.question}`,
    );
  await sql.end();
  process.exit(0);
}
const budget = Number(arg('budget'));
if (!(budget > 0))
  throw new Error('say how much you are willing to spend: --budget 0.50 (or --dry to see what would run)');
if (worst > budget)
  throw new Error(
    `the caps add up to $${worst.toFixed(2)}, over the budget of $${budget}: give fewer questions (--only) or a larger --budget`,
  );

const rows: {
  id: string;
  status: string;
  spent: number;
  seconds: number;
  partial: boolean;
  score?: Score;
  report?: string;
}[] = [];
for (const q of questions) {
  console.log(`\n--- ${q.id}: ${q.question}`);
  const t = await trial(q.question, q.days, q.capUsd, (l) => console.log(`    ${l}`));
  const done = t.outcome.status === 'done' ? t.outcome : undefined;
  rows.push({
    id: q.id,
    status: t.outcome.status,
    spent: t.outcome.spent,
    seconds: t.seconds,
    partial: done?.partial ?? false,
    score: done && scoreRun(done.report, { ids: q.expectIds }),
    report: done?.report.text,
  });
}

console.log(
  '\nid'.padEnd(22),
  'status'.padEnd(10),
  '$'.padStart(7),
  's'.padStart(5),
  'cited'.padStart(6),
  'invented'.padStart(9),
  'items'.padStart(7),
  'web'.padStart(6),
  'expected',
);
for (const r of rows) {
  const s = r.score;
  console.log(
    r.id.padEnd(21),
    (r.status + (r.partial ? '*' : '')).padEnd(10),
    r.spent.toFixed(3).padStart(7),
    String(r.seconds).padStart(5),
    (s ? `${Math.round(s.citationCoverage * 100)}%` : '-').padStart(6),
    String(s?.removedCitations ?? '-').padStart(9),
    (s ? `${s.itemsCited}/${s.itemsShown}` : '-').padStart(7),
    (s ? `${s.webCited}/${s.webShown}` : '-').padStart(6),
    s?.expectedTotal ? `found ${s.expectedFound}/${s.expectedTotal}, cited ${s.expectedCited}` : '',
  );
}
console.log(`total spent $${rows.reduce((a, r) => a + r.spent, 0).toFixed(3)} · * = partial (the cap was reached)`);
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
await sql.end();

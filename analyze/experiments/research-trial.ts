// A trial of deep research on one question, with the real models and the real tools (research, not part of the pipeline).
// READ ONLY on the database (the item search only reads) and nothing is written to the ledger or to research_runs; the money it spends is
// printed, and counts against the cap given. Costs real money: the cap defaults to 0.10 dollars.
//   pnpm tsx analyze/experiments/research-trial.ts "the question" [--cap 0.10] [--days 7] [--out <file.json>]
// Environment: OPENROUTER_API_KEY (the models and the embedding), DATABASE_URL (read), BRAVE_KEY (without it the web search tells the model it
// is not available). MODEL_RESEARCH and MODEL_RESEARCH_SEARCH choose the models. Many questions at once, with scores: research-gold.ts.
import { writeFileSync } from 'node:fs';
import { client as sql } from '../../store/db';
import { MODELS } from '../config';
import { scoreRun } from '../research/score';
import { trial } from './research-common';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const question = process.argv[2];
if (!question || question.startsWith('--'))
  throw new Error('usage: research-trial.ts "the question" [--cap 0.10] [--days 7] [--out file.json]');
const capUsd = Number(arg('cap') ?? 0.1);
const days = Number(arg('days') ?? 7);

console.log(
  `question: ${question}\ncap $${capUsd} · last ${days} days · main ${MODELS.research} · searcher ${MODELS.researchSearch}\n`,
);
const t = await trial(question, days, capUsd, console.log);
const { outcome } = t;

console.log(`\n=== ${outcome.status} · spent $${outcome.spent.toFixed(4)} of $${capUsd} · ${t.seconds}s`);
console.log('by what:', Object.fromEntries(Object.entries(t.costs).map(([k, v]) => [k, Number(v.toFixed(4))])));
if (outcome.status === 'done') {
  console.log('score:', scoreRun(outcome.report), `· partial=${outcome.partial}\n`);
  console.log(outcome.report.text);
}
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify({ question, capUsd, days, ...t }, null, 2));
await sql.end();

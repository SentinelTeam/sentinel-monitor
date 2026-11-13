// A trial of deep research on one question, with the real models and the real tools (research, not part of the pipeline).
// READ ONLY on the database (the item search only reads) and nothing is written to the ledger or to research_runs; the money it spends is
// printed, and counts against the cap given. Costs real money: the cap defaults to 0.10 dollars.
//   pnpm tsx analyze/experiments/research-trial.ts "the question" [--cap 0.10] [--days 7] [--out <file.json>]
// Environment: OPENROUTER_API_KEY (the models and the embedding), DATABASE_URL (read), BRAVE_KEY (without it the web search tells the model it
// is not available). MODEL_RESEARCH and MODEL_RESEARCH_SEARCH choose the models.
import { writeFileSync } from 'node:fs';
import { client as sql } from '../../store/db';
import { MODELS } from '../config';
import { runResearch, type TraceEvent } from '../research/loop';
import { researchTools } from '../research/tools';
import { loadResearchPrompts, realTurn } from '../research/worker';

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
const started = Date.now();
const trace: TraceEvent[] = [];
const costs: Record<string, number> = {};

const outcome = await runResearch(
  { question, days, capUsd },
  {
    turn: realTurn,
    makeTools: (evidence, onUsage) => researchTools({ evidence, days, onUsage }),
    prompts: loadResearchPrompts(),
    onUsage: (u, what) => void (costs[what] = (costs[what] ?? 0) + u.costUsd),
    emit: (e) => {
      trace.push(e);
      const t = ((Date.now() - started) / 1000).toFixed(0).padStart(3);
      const line =
        e.kind === 'tool'
          ? `${e.name}(${e.query.slice(0, 70)}) -> ${e.found.length} found`
          : e.kind === 'plan' || e.kind === 'findings'
            ? e.text.replace(/\s+/g, ' ').slice(0, 110)
            : e.kind === 'delegate'
              ? `#${e.id} ${e.question}`
              : e.kind === 'budget'
                ? e.message
                : e.kind === 'report'
                  ? `partial=${e.partial} removed citations=${e.removedCitations}`
                  : e.question.slice(0, 70);
      console.log(`${t}s $${e.spent.toFixed(4)} ${e.kind}${'delegate' in e ? ` #${e.delegate}` : ''}: ${line}`);
    },
  },
);

console.log(
  `\n=== ${outcome.status} · spent $${outcome.spent.toFixed(4)} of $${capUsd} · ${((Date.now() - started) / 1000).toFixed(0)}s`,
);
console.log('by what:', Object.fromEntries(Object.entries(costs).map(([k, v]) => [k, Number(v.toFixed(4))])));
if (outcome.status === 'done') {
  const { report } = outcome;
  console.log(
    `partial=${outcome.partial} · items shown ${report.items.length} (cited ${report.items.filter((i) => i.cited).length}) · web ${report.web.length} (cited ${report.web.filter((w) => w.cited).length}) · citations removed ${report.removed}\n`,
  );
  console.log(report.text);
}
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify({ question, capUsd, days, outcome, trace, costs }, null, 2));
await sql.end();

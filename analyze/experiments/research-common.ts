// One real research run, shared by the trial script (one question) and the gold runner (many): the real models, the real tools, READ ONLY on the
// database and nothing written to the ledger or to research_runs. Costs real money, up to the cap given.
import { runResearch, type Outcome, type TraceEvent } from '../research/loop';
import { researchTools } from '../research/tools';
import { loadResearchPrompts, modelFor, realTurn } from '../research/worker';

export interface Trial {
  outcome: Outcome;
  trace: TraceEvent[];
  costs: Record<string, number>; // by what: orchestrator, searcher, embedding, web
  seconds: number;
}

export async function trial(
  question: string,
  days: number,
  capUsd: number,
  log: (line: string) => void = () => {},
): Promise<Trial> {
  const started = Date.now();
  const trace: TraceEvent[] = [];
  const costs: Record<string, number> = {};
  const outcome = await runResearch(
    { question, days, capUsd },
    {
      turn: realTurn,
      makeTools: (evidence, onUsage) => researchTools({ evidence, days, onUsage }),
      prompts: loadResearchPrompts(),
      modelFor,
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
                    : e.kind === 'model'
                      ? `${e.role} turn, ${e.ms} ms, ${e.inputTokens} in / ${e.outputTokens} out, ${e.toolCalls} tool calls`
                      : e.kind === 'round'
                        ? `round ${e.round}`
                        : e.kind === 'leads'
                          ? `${e.leads.length} leads`
                          : e.kind === 'interim'
                            ? `report so far, ${e.text.length} characters`
                            : e.question.slice(0, 70);
        log(`${t}s $${e.spent.toFixed(4)} ${e.kind}${'delegate' in e ? ` #${e.delegate}` : ''}: ${line}`);
      },
    },
  );
  return { outcome, trace, costs, seconds: Math.round((Date.now() - started) / 1000) };
}

// The research loop (docs/designs/deep-research.md). Two levels:
//   the main model gets the question, writes a plan, and calls `delegate(sub_question)` for each thing to find out (several in one turn run
//   at the same time); when it has enough it answers in words, and that answer is the report;
//   a searcher is a short loop of its own: it calls search_items, web_search, search_discussions and read_thread, then writes what it found,
//   with the keys to cite and the leads worth following.
// The loop knows nothing of the network or the database: the model turn, the tools, the clock and the money are all passed in, so it is tested
// with a scripted model. Its job is the rules: the money (searching stops before the cap, with a reserve kept for the report), the limits
// (turns, delegations, parallel searches), cancelling, what a bad tool call is told, and the trace of everything that happened.
import { z } from 'zod';
import { RESEARCH } from '../config';
import { LlmError, isAnswerError } from '../lib/llm-error';
import type { ChatMessage, ToolTurn, ToolTurnOptions } from '../lib/openrouter';
import { type Report, cleanReport } from './cite';
import { type Evidence, type Tool, type ToolDetail, type Usage, defineTool, newEvidence } from './tools';

export type Role = 'orchestrator' | 'searcher';

// What the page draws, in order. `spent` is the run's total so far, in dollars.
export type TraceEvent = { at: string; spent: number } & (
  | { kind: 'start'; question: string; days: number; capUsd: number }
  | { kind: 'plan'; text: string }
  | { kind: 'delegate'; id: number; question: string }
  | { kind: 'tool'; delegate: number; name: string; query: string; found: string[]; ms?: number; detail?: ToolDetail }
  | {
      kind: 'model'; // one model turn: who, how long, how many tokens, what it cost, and how many tools it asked for
      role: Role;
      delegate?: number; // the search, for a searcher's turn
      model?: string;
      ms: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      toolCalls: number;
    }
  | { kind: 'findings'; delegate: number; text: string }
  | { kind: 'budget'; message: string }
  | { kind: 'report'; partial: boolean; removedCitations: number }
);
type Event = TraceEvent extends infer E ? (E extends unknown ? Omit<E, 'at' | 'spent'> : never) : never;

export interface LoopDeps {
  // One model turn. The loop gives the messages, the tools and an onUsage that counts the cost; the caller adds the model.
  turn: (
    role: Role,
    options: Pick<ToolTurnOptions, 'messages' | 'tools' | 'toolChoice' | 'onUsage'>,
  ) => Promise<ToolTurn>;
  // The tools a searcher may call, bound to this run's evidence. `onUsage` counts what they spend.
  makeTools: (evidence: Evidence, onUsage: (u: Usage, what: 'embedding' | 'web') => Promise<void>) => Tool[];
  prompts: { orchestrator: string; searcher: string };
  // Every cost of the run, as it happens (the caller records it in the ledger). `what` is the role or the tool that spent it.
  onUsage?: (u: Usage, what: string) => void | Promise<void>;
  emit?: (event: TraceEvent) => void | Promise<void>;
  // Asked before each model turn and tool call: true means the run was cancelled.
  shouldStop?: () => Promise<boolean>;
  today?: string; // YYYY-MM-DD, told to the models
  modelFor?: (role: Role) => string; // the model a role uses, for the trace
}

export interface RunInput {
  question: string;
  days: number;
  capUsd: number;
}

export type Outcome =
  { status: 'done'; report: Report; partial: boolean; spent: number } | { status: 'cancelled'; spent: number };

class Cancelled extends Error {}

// Runs `fn` over `items`, at most `limit` at a time; results in the order of the items.
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

const keysIn = (text: string) => [...text.matchAll(/^\[([ncptxwd]\d+)\]/gm)].map((m) => m[1]!);

export async function runResearch(input: RunInput, deps: LoopDeps): Promise<Outcome> {
  const evidence = newEvidence();
  let spent = 0;
  let delegations = 0;
  const today = deps.today ?? new Date().toISOString().slice(0, 10);

  const emit = async (e: Event) =>
    void (await deps.emit?.({ ...e, at: new Date().toISOString(), spent: round6(spent) } as TraceEvent));
  const charge = async (u: Usage, what: string) => {
    spent += u.costUsd;
    await deps.onUsage?.(u, what);
  };
  // Set when the run is over for any reason, so searches still going (they run at the same time) stop at their next step instead of spending on.
  let over = false;
  const stopIfCancelled = async () => {
    if (over || (await deps.shouldStop?.())) throw new Cancelled();
  };

  // Searching stops when the spend reaches the cap minus what the report needs, so a run normally ends under its cap.
  const reserve = Math.max(RESEARCH.minReserveUsd, input.capUsd * RESEARCH.reserveShare);
  const canSearch = () => spent < input.capUsd - reserve;

  const tools = deps.makeTools(evidence, (u, what) => charge(u, what));
  const toolByName = new Map(tools.map((t) => [t.name, t]));

  // One model turn, with its trace entry: who asked, how long it took, the tokens and the cost, and how many tools it asked for.
  async function modelTurn(
    role: Role,
    options: Pick<ToolTurnOptions, 'messages' | 'tools' | 'toolChoice'>,
    delegate?: number,
  ): Promise<ToolTurn> {
    const started = Date.now();
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    const t = await deps.turn(role, {
      ...options,
      onUsage: async (u) => {
        inputTokens += u.inputTokens;
        outputTokens += u.outputTokens;
        costUsd += u.costUsd;
        await charge(u, role);
      },
    });
    await emit({
      kind: 'model',
      role,
      ...(delegate !== undefined ? { delegate } : {}),
      ...(deps.modelFor ? { model: deps.modelFor(role) } : {}),
      ms: Date.now() - started,
      inputTokens,
      outputTokens,
      costUsd: round6(costUsd),
      toolCalls: t.toolCalls.length,
    });
    return t;
  }

  // What a tool call is told when the tool does not exist, and the trace entry for a call that ran.
  async function runToolCall(delegate: number, call: { name: string; arguments: string }): Promise<string> {
    await stopIfCancelled();
    const tool = toolByName.get(call.name);
    let detail: ToolDetail | undefined;
    const started = Date.now();
    const output = tool
      ? await tool.execute(call.arguments, (d) => void (detail = d))
      : `Error: there is no tool called ${call.name}. The tools are: ${tools.map((t) => t.name).join(', ')}.`;
    const took = Date.now() - started;
    let query = call.arguments.slice(0, 200);
    try {
      const a = JSON.parse(call.arguments) as { query?: unknown; key?: unknown };
      if (typeof a.query === 'string') query = a.query;
      else if (typeof a.key === 'string') query = `[${a.key}]`; // read_thread names the discussion it opens
    } catch {
      // the arguments were not JSON; the trace shows them as written
    }
    await emit({
      kind: 'tool',
      delegate,
      name: call.name,
      query,
      found: keysIn(output),
      ms: took,
      ...(detail ? { detail } : {}),
    });
    return output;
  }

  // A searcher: calls the tools for one sub-question, then writes what it found.
  async function search(id: number, question: string): Promise<string> {
    const messages: ChatMessage[] = [
      { role: 'system', content: deps.prompts.searcher },
      {
        role: 'user',
        content: `Today is ${today}. Our items cover the last ${input.days} days.\n\nSUB-QUESTION: ${question}`,
      },
    ];
    let toolCalls = 0;
    for (let turn = 1; ; turn++) {
      await stopIfCancelled();
      const last = turn > RESEARCH.searcherTurns || toolCalls >= RESEARCH.searcherToolCalls || !canSearch();
      if (last && turn > 1)
        messages.push({
          role: 'user',
          content: 'No more searching. Write what you found now, from the tool results above, with the keys to cite.',
        });
      const t = await modelTurn('searcher', { messages, tools, toolChoice: last ? 'none' : 'auto' }, id);
      messages.push(t.message);
      if (!t.toolCalls.length || last) return t.content ?? '(this search found nothing to report)';
      // A searcher has a number of tool calls in all, not only of turns: the first real run saw one make 8 searches in 4 turns, and a web
      // search costs money. The calls over the limit are answered with an error, so the model knows and writes its findings.
      const outputs = await Promise.all(
        t.toolCalls.map((c) =>
          ++toolCalls > RESEARCH.searcherToolCalls
            ? Promise.resolve(
                `Error: no more tool calls are allowed for this search (${RESEARCH.searcherToolCalls} at most). Write your findings now.`,
              )
            : runToolCall(id, c),
        ),
      );
      t.toolCalls.forEach((c, i) => messages.push({ role: 'tool', tool_call_id: c.id, content: outputs[i]! }));
    }
  }

  const delegateTool = defineTool({
    name: 'delegate',
    description:
      'Hand one sub-question to a searcher, which searches our collected items and the web and reports what it found, with the keys to cite. ' +
      'Make the sub-question specific and able to stand alone: the searcher knows nothing but what you write here.',
    parameters: z.object({ sub_question: z.string().min(5).max(500) }),
    example: '{"sub_question":"Which outlets reported the METR result, and what numbers did they give?"}',
    async run({ sub_question }) {
      if (!canSearch()) {
        await emit({ kind: 'budget', message: 'not searched: the budget for searching is used up' });
        return 'Not searched: the budget for searching is used up. Write the report from what you already have.';
      }
      const id = ++delegations;
      await emit({ kind: 'delegate', id, question: sub_question });
      let findings: string;
      try {
        findings = await search(id, sub_question);
      } catch (e) {
        // A searcher whose model kept giving unusable answers fails that one search, not the run (the money already spent stays useful).
        // The provider failing, a cancel or a database error still stop the run.
        if (!isAnswerError(e)) throw e;
        findings = `Error: this search failed (${(e as Error).message}). Try a differently worded sub-question, or go on without it.`;
      }
      await emit({ kind: 'findings', delegate: id, text: findings });
      return findings;
    },
  });

  // The main model.
  const messages: ChatMessage[] = [
    { role: 'system', content: deps.prompts.orchestrator },
    {
      role: 'user',
      content: `Today is ${today}. Our items cover the last ${input.days} days.\n\nQUESTION: ${input.question}`,
    },
  ];
  await emit({ kind: 'start', question: input.question, days: input.days, capUsd: input.capUsd });

  let partial = false;
  let forced = false;
  let nudged = false;
  try {
    for (let round = 1; ; round++) {
      await stopIfCancelled();
      const mustReport = round >= RESEARCH.maxRounds || !canSearch();
      if (mustReport && !forced) {
        forced = true;
        partial = true;
        const why = canSearch() ? 'the limit on rounds was reached' : 'the budget for searching is used up';
        await emit({ kind: 'budget', message: `writing the report now: ${why}` });
        messages.push({
          role: 'user',
          content: `Write the final report now from the findings you have (${why}). Say plainly what is missing.`,
        });
      }
      const t = await modelTurn('orchestrator', {
        messages,
        tools: [delegateTool],
        toolChoice: mustReport ? 'none' : 'auto',
      });
      messages.push(t.message);

      if (!t.toolCalls.length || mustReport) {
        if (!t.content) throw new LlmError('the research model gave no report', 'answer');
        if (!mustReport && delegations === 0 && !nudged) {
          // It answered without looking anything up: our items and the web are the point of the run, so ask once more.
          nudged = true;
          messages.push({
            role: 'user',
            content:
              'You have not searched yet. Plan the sub-questions and call delegate for each, then write the report from what comes back.',
          });
          continue;
        }
        if (delegations === 0) partial = true; // a report that rests on nothing we retrieved
        const report = cleanReport(t.content, evidence);
        await emit({ kind: 'report', partial, removedCitations: report.removed });
        return { status: 'done', report, partial, spent: round6(spent) };
      }

      if (t.content) await emit({ kind: 'plan', text: t.content });
      const calls = t.toolCalls;
      const outputs = await mapLimit(calls, RESEARCH.parallel, async (c, i) => {
        if (i >= RESEARCH.maxDelegates)
          return `Error: at most ${RESEARCH.maxDelegates} delegations in one turn; this one was not started. Ask again next turn if still needed.`;
        if (c.name !== 'delegate') return `Error: there is no tool called ${c.name}. The only tool is delegate.`;
        return delegateTool.execute(c.arguments);
      });
      calls.forEach((c, i) => messages.push({ role: 'tool', tool_call_id: c.id, content: outputs[i]! }));
    }
  } catch (e) {
    over = true;
    if (e instanceof Cancelled) return { status: 'cancelled', spent: round6(spent) };
    throw e;
  }
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

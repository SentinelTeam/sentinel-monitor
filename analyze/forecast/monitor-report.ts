// What the monitor's own data says about a forecasting question: the reading material of versions 2 and 4 (analyze/forecast/versions.ts).
// A small agent searches the kept items and writes a rundown for the forecaster, the same job the forecaster's web researcher does in
// version 3, with the same instruction (Metaculus's template) and our searches in place of the web.
// The date limit of GitHub issue 31 is enforced inside the search tool: an item that entered the monitor after the limit is never returned,
// whatever the agent asks for, and read_item only opens what a search returned.
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, NOVELTY, PROMPTS, RESEARCH } from '../config';
import { loadPrompt } from '../items';
import { findItems } from '../lib/find-items';
import { callTools } from '../lib/openrouter';
import { newEvidence, researchTools } from '../research/tools';
import { type Turn, askJson } from './questions';

type Usage = { costUsd: number; inputTokens: number; outputTokens: number };
export interface MonitorReport {
  report: string;
  sources: { key: string; what: string }[]; // the items the report cites
}
const TOOLS = ['search_items', 'read_item'];
const Report = z.object({ report: z.string().min(1) });

// findItems, without the items that entered the monitor after `until` (analyzable_items.enqueued_at: when the item was first seen).
export const findUntil =
  (until: Date, find: typeof findItems = findItems): typeof findItems =>
  async (...args) => {
    const found = await find(...args);
    if (!found.length) return found;
    const ids = found.map((f) => Number(f.key.slice(1)));
    const early = await sql<{ id: number }[]>`
      SELECT id::int FROM analyzable_items WHERE id = ANY(${ids}::bigint[]) AND enqueued_at <= ${until.toISOString()}::timestamptz`;
    const ok = new Set(early.map((r) => r.id));
    return found.filter((f) => ok.has(Number(f.key.slice(1))));
  };

export interface ReportDeps {
  turn: Turn;
  find: typeof findItems;
  prompt: string;
  onUsage: (u: Usage, model: string) => void | Promise<void>;
}
export function realReportDeps(onUsage: ReportDeps['onUsage']): ReportDeps {
  const model = MODELS.research;
  return {
    turn: (o) => callTools({ ...o, model, effort: EFFORT.research, onUsage: (u) => onUsage(u, model) }),
    find: findItems,
    prompt: loadPrompt(PROMPTS.forecastMonitorReport),
    onUsage,
  };
}

// The rundown for one question, from items the monitor had by `until`. The agent is given the title and the rule, never the background.
export async function monitorReport(
  q: { title: string; resolution: string },
  until: Date,
  deps: ReportDeps,
): Promise<MonitorReport> {
  const evidence = newEvidence();
  const tools = researchTools({
    evidence,
    days: RESEARCH.maxDays,
    find: findUntil(until, deps.find),
    onUsage: (u, what) => deps.onUsage(u, what === 'embedding' ? NOVELTY.model : 'web-search'),
  }).filter((t) => TOOLS.includes(t.name));
  const { report } = await askJson(
    { turn: deps.turn },
    Report,
    [
      { role: 'system', content: deps.prompt },
      {
        role: 'user',
        content: `Today is ${until.toISOString().slice(0, 10)}.\n\nQuestion:\n${q.title}\n\nThis question's outcome will be determined by the specific criteria below:\n${q.resolution}`,
      },
    ],
    tools,
  );
  const cited = new Set([...report.matchAll(/\b([ncptx]\d+)\b/g)].map((m) => m[1]!));
  const sources = [...evidence.items.values()]
    .filter((i) => cited.has(i.key))
    .map((i) => ({
      key: i.key,
      what: `${i.source} · ${i.publishedAt.slice(0, 10)} · ${(i.title ?? i.summary).replace(/\s+/g, ' ').slice(0, 140)}`,
    }));
  return { report, sources };
}

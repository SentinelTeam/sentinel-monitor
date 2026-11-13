// Showing a research run: its trace (what the model planned, each search and what it found) and its report. The report's text is read with the
// helpers of ask/lookup.ts (headings, lists, "[n12]" and "[w3]" marks).
import type { ResearchStep } from '../../api/contract';

export const CAPS = [0.1, 0.25, 0.5]; // the same list as RESEARCH.caps (analyze/config.ts); the API refuses any other
export const DAYS = [1, 3, 7, 14, 30];

export const RESEARCH_STATUS_TEXT: Record<string, string> = {
  queued: 'waiting for the worker',
  working: 'researching',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
};

export interface SearchView {
  type: 'search';
  id: number;
  question: string;
  tools: { name: string; query: string; found: string[] }[];
  findings: string | null; // null while the search is still going
}
export type TraceBlock = { type: 'plan'; text: string } | { type: 'note'; text: string } | SearchView;

// The events in order, with each search's tool calls and findings gathered under it. The searches run at the same time, so their events are
// mixed in the trace; a search is shown where it started.
export function traceBlocks(steps: ResearchStep[]): TraceBlock[] {
  const blocks: TraceBlock[] = [];
  const search = new Map<number, SearchView>();
  for (const s of steps) {
    if (s.kind === 'plan') blocks.push({ type: 'plan', text: s.text });
    else if (s.kind === 'budget') blocks.push({ type: 'note', text: s.message });
    else if (s.kind === 'delegate') {
      const view: SearchView = { type: 'search', id: s.id, question: s.question, tools: [], findings: null };
      search.set(s.id, view);
      blocks.push(view);
    } else if (s.kind === 'tool') search.get(s.delegate)?.tools.push({ name: s.name, query: s.query, found: s.found });
    else if (s.kind === 'findings') {
      const view = search.get(s.delegate);
      if (view) view.findings = s.text;
    }
  }
  return blocks;
}

// What a tool call found, in words: "6 web results" or "10 of our items".
export function foundText(name: string, found: string[]): string {
  const n = found.length;
  if (name === 'web_search') return `${n} web ${n === 1 ? 'result' : 'results'}`;
  return `${n} of our ${n === 1 ? 'item' : 'items'}`;
}

export const TOOL_LABEL: Record<string, string> = { search_items: 'our items', web_search: 'the web' };

// The money spent so far: the last event says it; a run that has not started has spent nothing.
export function spentSoFar(steps: ResearchStep[], costUsd: number): number {
  return Math.max(costUsd, steps.at(-1)?.spent ?? 0);
}

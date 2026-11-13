// The tools the research model can call (docs/designs/deep-research.md): search our kept items, search the web. A tool is a name, a description,
// the arguments it takes (a zod schema, sent to the model as JSON schema) and a function that returns text for the model to read.
// Everything a tool shows the model is also kept in the run's `Evidence`, under the key the model must cite it by ([n12] for an item of ours,
// [w3] for a web page), so that the report's citations can be checked against what was really retrieved (analyze/research/cite.ts).
import { z } from 'zod';
import { RESEARCH } from '../config';
import { clip } from '../items';
import { type WebResult, type Search, braveSearch } from '../lib/brave';
import { findItems } from '../lib/find-items';
import { type Found, kindName } from '../lib/lookup';
import type { ToolSpec } from '../lib/openrouter';

export type Usage = { costUsd: number; inputTokens: number; outputTokens: number };

// What a run has retrieved so far: our items by their key (n12, p3, ...) and web pages by theirs (w1, w2, ...).
export interface Evidence {
  items: Map<string, Found>;
  web: Map<string, WebResult & { key: string }>;
}
export const newEvidence = (): Evidence => ({ items: new Map(), web: new Map() });

export interface Tool extends ToolSpec {
  // Runs the tool on the arguments as the model wrote them (text). Always returns text for the model: an unusable call is answered with what
  // was wrong, so the model can try again. Only a failure that is not the model's (a database error, a provider failing) is thrown.
  execute(rawArguments: string): Promise<string>;
}

// A tool that could not do its job for a reason the model can work around ("web search is down"): shown to the model, not thrown on.
export class ToolFailed extends Error {}

export function defineTool<A>(def: {
  name: string;
  description: string;
  parameters: z.ZodType<A>;
  example: string;
  run: (args: A) => Promise<string>;
}): Tool {
  return {
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    async execute(raw) {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return `Error: the arguments of ${def.name} were not valid JSON. Send a JSON object such as ${def.example}`;
      }
      const parsed = def.parameters.safeParse(json);
      if (!parsed.success) return `Error: bad arguments for ${def.name}: ${z.prettifyError(parsed.error)}`;
      try {
        return await def.run(parsed.data);
      } catch (e) {
        if (e instanceof ToolFailed) return `Error: ${e.message}`;
        throw e;
      }
    },
  };
}

export interface ToolDeps {
  evidence: Evidence;
  days: number; // how far back the run's items may be
  // What a tool spent: the embedding of a query, a web search. `what` says which ('embedding' or 'web').
  onUsage: (u: Usage, what: 'embedding' | 'web') => void | Promise<void>;
  find?: typeof findItems; // replaceable, so tests need no database
  webSearch?: Search; // replaceable, so tests need no network
}

const day = (iso: string) => iso.slice(0, 10);

// One item as the model reads it. The summary was written by a model from the source; the text is untrusted all the same (the prompt says so).
function renderItem(i: Found): string {
  const lang = i.lang && i.lang !== 'en' ? ` · language ${i.lang}` : '';
  const lines = [`[${i.key}] ${kindName(i.kind)} · ${i.source} · ${day(i.publishedAt)}${lang}`];
  if (i.title) lines.push(`TITLE: ${clip(i.title, 200)}`);
  lines.push(`SUMMARY: ${clip(i.summary, RESEARCH.itemChars)}`);
  if (i.copies > 1) lines.push(`(${i.copies - 1} more items carried this same headline)`);
  return lines.join('\n');
}

export function researchTools(deps: ToolDeps): Tool[] {
  const find = deps.find ?? findItems;
  const webSearch = deps.webSearch ?? braveSearch;
  const { evidence } = deps;

  const searchItems = defineTool({
    name: 'search_items',
    description:
      'Search the news, posts and comments our own system collected and summarised. Describe what you look for in a sentence or a few key words ' +
      '(names, places, numbers). Returns up to ' +
      RESEARCH.itemsPerSearch +
      ' items, each with a key such as [n12] to cite. Use a different query, or a wider window, if nothing relevant comes back.',
    parameters: z.object({
      query: z.string().min(3).max(RESEARCH.queryMaxChars),
      days: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .describe('how many days back to look; the default is the run’s window'),
    }),
    example: '{"query":"METR report on AI task length"}',
    async run({ query, days }) {
      const window = days ?? deps.days;
      const found = await find(query, window, RESEARCH.itemsPerSearch, (u) => deps.onUsage(u, 'embedding'));
      for (const f of found) evidence.items.set(f.key, f);
      if (!found.length)
        return `No collected item matches "${query}" in the last ${window} days. Try other words, or a wider window.`;
      return `${found.length} items for "${query}" (last ${window} days):\n\n${found.map(renderItem).join('\n\n')}`;
    },
  });

  const webSearchTool = defineTool({
    name: 'web_search',
    description:
      'Search the web. Returns up to ' +
      RESEARCH.webResults +
      ' results with title, address and a short description (not the page itself), each with a key such as [w1] to cite. ' +
      'Use it for what our own items may not have: the original source, official statements, what others report.',
    parameters: z.object({ query: z.string().min(3).max(RESEARCH.queryMaxChars) }),
    example: '{"query":"METR time horizon report"}',
    async run({ query }) {
      let results: WebResult[];
      try {
        results = await webSearch(query, RESEARCH.webResults);
      } catch (e) {
        // no key, a quota, a timeout: the run goes on without the web
        throw new ToolFailed(
          `web search is not available (${(e as Error).message}). Continue with what our own items say.`,
        );
      }
      await deps.onUsage({ costUsd: RESEARCH.webSearchUsd, inputTokens: 0, outputTokens: 0 }, 'web');
      if (!results.length) return `No web results for "${query}". Try other words.`;
      const lines = results.map((r) => {
        // the same page found twice keeps its key
        let key = [...evidence.web.values()].find((w) => w.url === r.url)?.key;
        if (!key) {
          key = `w${evidence.web.size + 1}`;
          evidence.web.set(key, { ...r, key });
        }
        return `[${key}] ${clip(r.title, 200)}\nADDRESS: ${r.url}\nDESCRIPTION: ${clip(r.description, RESEARCH.snippetChars)}`;
      });
      return `${results.length} web results for "${query}":\n\n${lines.join('\n\n')}`;
    },
  });

  return [searchItems, webSearchTool];
}

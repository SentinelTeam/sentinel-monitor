// The original article of the sources a report lists. A tweet or a Reddit post that says "Reuters reported…" but links to nothing gets
// its article found: a web search from the first sentence of its summary, then a cheap model picks the result that reports the same
// event from the outlet named, or none. Only the top sources of each point (the ones the copy lists) that have no link outside
// Reddit or Twitter and attribute their news to a source are searched, at most ORIGINALS.maxPerReport a report, and only when BRAVE_KEY is in .env.
// The item then links to the article and keeps its own page as the discussion, marked urlFoundBy 'search', because a model picked it.
import { z } from 'zod';
import { mapLimited, errorText } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, ORIGINALS, PROMPTS, WEB_SEARCH_USD } from '../config';
import { loadPrompt } from '../items';
import { braveSearch, type Search, type WebResult } from '../lib/brave';
import { cleanLink, isOutside } from '../lib/links';
import { callJson } from '../lib/openrouter';
import { recordSpend } from '../lib/spend';
import { ReportContent } from './report-schema';

type Content = z.infer<typeof ReportContent>;
type Item = Content['items'][string];

const SOURCES_LISTED = 3; // frontend/reader/markdown.ts SOURCES_COPIED: the sources the copy lists

// Whether a summary attributes its news to a source: a verb of attribution, or a well-known outlet. Only these items are searched. A
// tweet that says what happened without saying where it comes from has no original to find, and the search only turns up other
// articles about the same event (in a trial, 9 of 10 such items got one, none of them the item's source).
const ATTRIBUTION =
  /\b(report(s|ed|ing)?|according to|citing|cites|cited|investigation|press release|statement|published)\b/i;
const OUTLET =
  /\b(Reuters|Associated Press|AP|AFP|BBC|CNN|CBS|NBC|ABC News|Fox News|NPR|Bloomberg|Guardian|New York Times|Washington Post|Wall Street Journal|Financial Times|Axios|Politico|Al Jazeera|Haaretz|Times of Israel|Kyiv Independent)\b/;
export const namesSource = (summary: string): boolean => ATTRIBUTION.test(summary) || OUTLET.test(summary);

// The sources of a point the copy lists, by the same rule as frontend/reader/markdown.ts topSources: the most important first, the
// newest first among equals, an address once, three in all.
export function listedIds(point: { items: string[] }, items: Content['items']): string[] {
  const seen = new Set<string>();
  return point.items
    .filter((id) => items[id])
    .sort(
      (a, b) =>
        items[b]!.importance - items[a]!.importance ||
        Date.parse(items[b]!.publishedAt) - Date.parse(items[a]!.publishedAt),
    )
    .filter((id) => {
      const url = items[id]!.url;
      return !url || (!seen.has(url) && !!seen.add(url));
    })
    .slice(0, SOURCES_LISTED);
}

// The listed sources that have no link outside Reddit or Twitter, are of a kind that cites articles and attribute their news to a source.
export function candidateIds(content: Content, max = ORIGINALS.maxPerReport): string[] {
  const ids = new Set<string>();
  for (const s of content.sections)
    for (const p of s.points)
      for (const id of listedIds(p, content.items)) {
        const it = content.items[id]!;
        if (ORIGINALS.kinds.includes(it.kind) && !isOutside(it.url) && namesSource(it.summary)) ids.add(id);
      }
  return [...ids].slice(0, max);
}

// What to search for: the first sentence of the summary ("Reuters reported that missiles hit Aden airport."), or the first few when it is
// short ("The U.S. said"), cut at ORIGINALS.queryChars. The title when there is no summary.
export function queryOf(item: Pick<Item, 'summary' | 'title'>): string {
  const text = (item.summary || item.title || '').replace(/\s+/g, ' ').trim();
  let query = '';
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    query = query ? `${query} ${sentence}` : sentence;
    if (query.length >= 60) break;
  }
  return query.length > ORIGINALS.queryChars ? query.slice(0, ORIGINALS.queryChars).replace(/\s+\S*$/, '') : query;
}

const Pick = z.strictObject({ choice: z.number().int().min(0).max(ORIGINALS.results), reason: z.string() });

export function renderJudge(item: Item, results: WebResult[]): string {
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
  return [
    `ITEM (${item.kind.replace('_', ' ')} · ${item.source} · ${item.publishedAt.slice(0, 10)})`,
    item.title ? `TITLE: ${clip(item.title, 200)}` : '',
    `SUMMARY: ${clip(item.summary, 600)}`,
    '',
    'RESULTS',
    ...results.map((r, n) => {
      const host = new URL(r.url).hostname.replace(/^www\./, '');
      return `${n + 1}. [${host}] ${clip(r.title, 150)}\n   ${clip(r.description, ORIGINALS.snippetChars)}`;
    }),
  ]
    .filter((l, n, all) => l !== '' || all[n - 1] !== '')
    .join('\n');
}

export interface OriginalsOutcome {
  content: Content;
  searched: number; // items a search was made for (the ones decided before are not counted)
  found: number; // items whose url is now an article found by search, including earlier decisions
  costUsd: number; // the model calls and the searches (WEB_SEARCH_USD each)
}

export async function findOriginals(
  content: Content,
  opts: { search?: Search; log?: (m: string) => void } = {},
): Promise<OriginalsOutcome> {
  const log = opts.log ?? (() => {});
  const nothing: OriginalsOutcome = { content, searched: 0, found: 0, costUsd: 0 };
  if (!opts.search && !process.env.BRAVE_KEY) return nothing;
  const search = opts.search ?? braveSearch;
  const ids = candidateIds(content);
  if (ids.length === 0) return nothing;

  const known = await sql<{ id: string; status: string; url: string | null }[]>`
    SELECT item_id::text AS id, status, url FROM item_originals WHERE item_id = ANY(${ids}::bigint[])`;
  const decided = new Map(known.map((k) => [k.id, k]));
  const record = recordSpend('original', MODELS.original);
  // A search that answered is counted, as research counts its own: a row under the model name 'web'.
  const recordSearch = recordSpend('original', 'web');
  let costUsd = 0;
  let searched = 0;

  await mapLimited(
    ids.filter((id) => !decided.has(id)),
    ORIGINALS.concurrency,
    async (id) => {
      const item = content.items[id]!;
      const query = queryOf(item);
      if (!query) return;
      try {
        // The model sees only results from outside Reddit and Twitter, and not the item's own page.
        const results = (await search(query)).filter((r) => isOutside(r.url) && r.url !== item.url);
        searched++;
        costUsd += WEB_SEARCH_USD;
        await recordSearch({ costUsd: WEB_SEARCH_USD, inputTokens: 0, outputTokens: 0 });
        let pick: WebResult | null = null;
        if (results.length > 0) {
          const answer = await callJson({
            model: MODELS.original,
            effort: EFFORT.original,
            system: loadPrompt(PROMPTS.original),
            user: renderJudge(item, results),
            schema: Pick,
            schemaName: 'original_pick',
            onUsage: async (u) => {
              costUsd += u.costUsd;
              await record(u);
            },
          });
          pick = answer.choice >= 1 ? (results[answer.choice - 1] ?? null) : null;
        }
        const url = pick ? cleanLink(pick.url) : null;
        await sql`
          INSERT INTO item_originals (item_id, status, url, title, query, model)
          VALUES (${id}::bigint, ${url ? 'found' : 'none'}, ${url}, ${pick?.title ?? null}, ${query}, ${MODELS.original})
          ON CONFLICT (item_id) DO UPDATE SET status = excluded.status, url = excluded.url, title = excluded.title,
            query = excluded.query, model = excluded.model, searched_at = now()`;
        decided.set(id, { id, status: url ? 'found' : 'none', url });
      } catch (e) {
        log(`originals: item ${id} left as it is (${errorText(e)})`); // the network, the key, the model: no row, tried again next time
      }
    },
  );

  const items = { ...content.items };
  let found = 0;
  for (const [id, d] of decided) {
    const item = items[id];
    if (d.status !== 'found' || !d.url || !item) continue;
    items[id] = { ...item, url: d.url, discussionUrl: item.url ?? item.discussionUrl ?? null, urlFoundBy: 'search' };
    found++;
  }
  return { content: ReportContent.parse({ ...content, items }), searched, found, costUsd };
}

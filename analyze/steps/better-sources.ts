// A better source for the points of a report that list no good outlet (issue 11). A point lists its three best sources (listedIds, the
// ones the copy shows); when none of them is on the list of good outlets (analyze/lib/outlets.ts) and the point is rated
// BETTER_SOURCES.minImportance or more, a web search is made from its headline, over the past week. Only the results from good outlets
// that are not live blogs are kept, and a cheap model picks the one that reports the same event, or none. The article is added to the point as `betterSource`:
// the point keeps its own sources. With no good outlet among the results the model is not called. Only when BRAVE_KEY is in .env.
// Nothing is remembered between reports: a report made again searches again.
import { z } from 'zod';
import { errorText, mapLimited } from '../../collect/_shared/util';
import { BETTER_SOURCES, EFFORT, MODELS, PROMPTS, WEB_SEARCH_USD } from '../config';
import { loadPrompt } from '../items';
import { braveSearch, type Search, type WebResult } from '../lib/brave';
import { cleanLink } from '../lib/links';
import { callJson } from '../lib/openrouter';
import { isGoodOutlet } from '../lib/outlets';
import { recordSpend } from '../lib/spend';
import { listedIds } from './originals';
import { ReportContent, type BetterSource } from './report-schema';

type Content = z.infer<typeof ReportContent>;
type Point = Content['sections'][number]['points'][number];

// The points rated minImportance or more none of whose listed sources is from a good outlet, in the report's order.
export function pointsWithoutGoodOutlet(content: Content, minImportance = BETTER_SOURCES.minImportance): Point[] {
  return content.sections.flatMap((s) =>
    s.points.filter((p) => {
      const listed = listedIds(p, content.items).map((id) => content.items[id]!);
      return listed.some((it) => it.importance >= minImportance) && !listed.some((it) => isGoodOutlet(it.url));
    }),
  );
}

// A live blog, by its address: a page of many short entries that changes through the day, not an article about one event.
// /live/ as a folder (BBC, the Guardian), or a folder that starts with liveblog, live-blog, live-news or live-updates.
export const isLiveBlog = (url: string): boolean => {
  try {
    return /\/(live|live-?blog[^/]*|live-news[^/]*|live-updates[^/]*)(\/|$)/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

const siteOf = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

// What the model reads: the point, then the results from good outlets, numbered.
export function renderPointJudge(point: Pick<Point, 'headline' | 'text'>, date: string, results: WebResult[]): string {
  return [
    `POINT (report of ${date})`,
    `HEADLINE: ${clip(point.headline, 200)}`,
    `TEXT: ${clip(point.text, BETTER_SOURCES.textChars)}`,
    '',
    'RESULTS',
    ...results.map(
      (r, n) =>
        `${n + 1}. [${siteOf(r.url)}] ${clip(r.title, 150)}\n   ${clip(r.description, BETTER_SOURCES.snippetChars)}`,
    ),
  ].join('\n');
}

const Pick = z.strictObject({ choice: z.number().int().min(0).max(BETTER_SOURCES.results), reason: z.string() });

// Which of the results reports the event of the point: its number from 1, or 0 for none. Replaceable so tests need no model.
export type Judge = (point: Point, date: string, results: WebResult[]) => Promise<{ choice: number; costUsd: number }>;

const modelJudge: Judge = async (point, date, results) => {
  const record = recordSpend('better-source', MODELS.original);
  let costUsd = 0;
  const answer = await callJson({
    model: MODELS.original, // the cheap model that picks among search results for the original-source search
    effort: EFFORT.original,
    system: loadPrompt(PROMPTS.betterSource),
    user: renderPointJudge(point, date, results),
    schema: Pick,
    schemaName: 'better_source_pick',
    onUsage: async (u) => {
      costUsd += u.costUsd;
      await record(u);
    },
  });
  return { choice: answer.choice, costUsd };
};

export interface BetterSourcesOutcome {
  content: Content;
  searched: number; // points a search was made for
  judged: number; // of those, the ones with a good outlet among the results: the model was asked
  found: number; // points that now have a better source
  costUsd: number; // the searches (WEB_SEARCH_USD each) and the model calls
}

export async function findBetterSources(
  content: Content,
  opts: { search?: Search; judge?: Judge; log?: (m: string) => void } = {},
): Promise<BetterSourcesOutcome> {
  const log = opts.log ?? (() => {});
  const nothing: BetterSourcesOutcome = { content, searched: 0, judged: 0, found: 0, costUsd: 0 };
  if (!opts.search && !process.env.BRAVE_KEY) return nothing;
  // A search that answered is counted, as the original-source search counts its own: a row under the model name 'web'.
  const recordSearch = opts.search ? null : recordSpend('better-source', 'web');
  const search = opts.search ?? braveSearch;
  const judge = opts.judge ?? modelJudge;
  const points = pointsWithoutGoodOutlet(content).slice(0, BETTER_SOURCES.maxPerReport);
  if (points.length === 0) return nothing;

  const found = new Map<string, BetterSource>(); // by point id
  let searched = 0;
  let judged = 0;
  let costUsd = 0;
  await mapLimited(points, BETTER_SOURCES.concurrency, async (point) => {
    try {
      const own = new Set(point.items.map((id) => content.items[id]?.url).filter(Boolean));
      const all = await search(point.headline, BETTER_SOURCES.results, { freshness: BETTER_SOURCES.freshness });
      searched++;
      costUsd += WEB_SEARCH_USD;
      await recordSearch?.({ costUsd: WEB_SEARCH_USD, inputTokens: 0, outputTokens: 0 });
      const results = all.filter(
        (r) => isGoodOutlet(r.url) && !isLiveBlog(r.url) && !own.has(r.url) && !own.has(cleanLink(r.url)),
      );
      if (results.length === 0) return;
      judged++;
      const answer = await judge(point, content.date, results);
      costUsd += answer.costUsd;
      const pick = answer.choice >= 1 ? results[answer.choice - 1] : undefined;
      if (pick) found.set(point.id, { title: pick.title, url: cleanLink(pick.url), site: siteOf(pick.url) });
    } catch (e) {
      log(`better sources: point ${point.id} left as it is (${errorText(e)})`); // the network, the key, the model
    }
  });
  if (found.size === 0) return { ...nothing, searched, judged, costUsd };

  const sections = content.sections.map((s) => ({
    ...s,
    points: s.points.map((p) => (found.has(p.id) ? { ...p, betterSource: found.get(p.id)! } : p)),
  }));
  return { content: ReportContent.parse({ ...content, sections }), searched, judged, found: found.size, costUsd };
}

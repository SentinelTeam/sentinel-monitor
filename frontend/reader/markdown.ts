// Digest text for pasting into notes or a message or saving as a file: the headline, the text as a quote, and the best few sources.
// The daily page writes a point, the weekly pages write a storyline built from the daily points. The threat is not in it: the copy
// of all the marked (marked.ts) groups the items under their threats.
// Two formats. `plain` is what the old eye-of-sauron notes file looked like: lines of text and bare URLs, easy to edit by hand (replace
// a URL, delete a line). `markdown` has the same content with headings and links. Plain is the default; Settings → Export changes it.
import type { Digest, WeeklyDigest } from '../../api/schemas';
import * as f from '../lib/format';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];
type Storyline = WeeklyDigest['report']['sections'][number]['storylines'][number];

export type ExportFormat = 'plain' | 'markdown';
export const DEFAULT_FORMAT: ExportFormat = 'plain';
export const isExportFormat = (v: unknown): v is ExportFormat => v === 'plain' || v === 'markdown';

// How many sources an item lists. The page shows all of them; the copy is for editing, and ten links per item was too much.
export const SOURCES_COPIED = 3;

// What a source line needs; a daily item and a weekly source both have it.
type Source = {
  key?: string; // weekly sources only: the same item can be behind more than one daily point
  kind: keyof typeof f.ITEM_KIND_LABEL;
  source: string;
  title: string;
  url: string | null;
  discussionUrl?: string | null;
  urlFoundBy?: 'search' | null; // the address was found by a web search and picked by a model, not read from the item
  publishedAt: string;
  importance: number;
};

// The best few: the most important first, the newest first among equals. A source whose address is already listed is skipped: two
// comments under one article link to the same article, and listing it twice would use up two of the places.
export function topSources<T extends { importance: number; publishedAt: string; url?: string | null }>(
  list: T[],
  n = SOURCES_COPIED,
): T[] {
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => b.importance - a.importance || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((it) => !it.url || (!seen.has(it.url) && !!seen.add(it.url)))
    .slice(0, n);
}

// The article from a good outlet that the daily report found for a point by a web search (analyze/steps/better-sources.ts): the main
// source of the point, listed before its own.
export type BetterSource = NonNullable<Point['betterSource']>;

// The main source of a storyline: the better source of the newest of its daily points that has one.
export function storylineBetterSource(l: Storyline, points: WeeklyDigest['points']): BetterSource | undefined {
  return l.points
    .flatMap((p) => {
      const info = points[`${p.digestId}/${p.pointId}`];
      return info?.betterSource ? [{ date: info.date, better: info.betterSource }] : [];
    })
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.better;
}

// A web search and a model found the address, so it may be wrong; the line is for the person editing the copy to check and delete.
const FOUND_BY_SEARCH = 'found by search, check it';

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const where = (it: Source) =>
  `${f.sourceName(it.source)}, ${f.ITEM_KIND_LABEL[it.kind]}, ${f.dayMonthTime(it.publishedAt)} UTC`;

function markdownSource(it: Source): string {
  const title = oneLine(it.title);
  const link = it.url ? `[${title}](${it.url})` : title;
  const note = it.urlFoundBy === 'search' ? ` · ${FOUND_BY_SEARCH}` : '';
  return `- ${link} (${where(it)})${note}${it.discussionUrl ? ` · [discussion](${it.discussionUrl})` : ''}`;
}

// One line of a list: title (where, kind, time), then the bare address, so it is the one thing to replace.
function plainSource(it: Source): string {
  return [
    `- ${oneLine(it.title)} (${where(it)})`,
    ...(it.url ? [it.url] : []),
    ...(it.urlFoundBy === 'search' ? [`(${FOUND_BY_SEARCH})`] : []),
    ...(it.discussionUrl ? [`discussion: ${it.discussionUrl}`] : []),
  ].join(' ');
}

const markdownBetter = (b: BetterSource): string =>
  `- [${oneLine(b.title)}](${b.url}) (${b.site}) · ${FOUND_BY_SEARCH}`;
const plainBetter = (b: BetterSource): string => `- ${oneLine(b.title)} (${b.site}) ${b.url} (${FOUND_BY_SEARCH})`;

// The text as a quote, every line of it.
const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');

// The headline, a blank line, the text as a quote, then after a blank line "Sources:" and a list of them, one per line: the better
// source first when there is one, then the best of its own, SOURCES_COPIED in all.
function write(format: ExportFormat, headline: string, text: string, own: Source[], better?: BetterSource): string {
  const lines = [format === 'markdown' ? `### ${headline}` : headline, '', quoted(text)];
  const sources = better
    ? topSources(
        own.filter((it) => it.url !== better.url),
        SOURCES_COPIED - 1,
      )
    : topSources(own);
  if (better || sources.length > 0)
    lines.push(
      '',
      'Sources:',
      ...(better ? [format === 'markdown' ? markdownBetter(better) : plainBetter(better)] : []),
      ...sources.map(format === 'markdown' ? markdownSource : plainSource),
    );
  return lines.join('\n') + '\n';
}

export function pointMarkdown(point: Point, items: Report['items'], format: ExportFormat = DEFAULT_FORMAT): string {
  const sources = point.items
    .map((id) => items[id])
    .filter((it) => it !== undefined)
    .map((it) => ({ ...it, title: it.title || it.summary.slice(0, 100) }));
  return write(format, point.headline, point.text, sources, point.betterSource);
}

// A weekly storyline: its best sources come from all the daily points behind it, not a few for each day.
export function storylineMarkdown(
  l: Storyline,
  points: WeeklyDigest['points'],
  format: ExportFormat = DEFAULT_FORMAT,
): string {
  const byKey = new Map<string, Source>();
  for (const p of l.points) for (const it of points[`${p.digestId}/${p.pointId}`]?.items ?? []) byKey.set(it.key, it);
  return write(format, l.headline, l.text, [...byKey.values()], storylineBetterSource(l, points));
}

// A file name from a headline: "Iran's talks stall, again" → "irans-talks-stall-again.md".
export function markdownFileName(headline: string): string {
  const slug = headline
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'digest'}.md`;
}

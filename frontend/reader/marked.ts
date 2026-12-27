// Items an analyst has marked to download together. They live in the browser (localStorage), so they follow the analyst across the
// Daily, Weekly and AI pages but not across devices. Each mark keeps the item's text as it was when marked, so "download all"
// works on any page, not only the one the item came from.
// This file is plain functions; the storage and the React hook are in markedStore.ts.
import type { ReaderAction } from '../../api/schemas';
import type { ExportFormat } from './markdown';

// `texts` has the item written in each format, so "download all" follows the format chosen in Settings → Export at the time of the
// download, not at the time of the mark. `desk` is the threat it was filed under, as the page names it ("Military"). `items` are the
// items behind it (analyzable_items.id), for the record of what readers do (actionOf); a mark made before that record has none.
export type Marked = {
  id: string;
  headline: string;
  desk: string;
  texts: Record<ExportFormat, string>;
  items?: number[];
};

const isText = (v: unknown): v is string => typeof v === 'string';

// What was stored, read defensively: a hand-edited or older value must not break a page. A mark made before there were two formats
// has one `markdown` text and no desk: it is kept, with that text in both formats and no threat (it lands under "Other").
export function parseMarked(raw: string | null): Marked[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.flatMap((m): Marked[] => {
    if (!m || !isText(m.id) || !isText(m.headline)) return [];
    const desk = isText(m.desk) ? m.desk : '';
    const items = Array.isArray(m.items) && m.items.every(isItemId) ? { items: m.items as number[] } : {};
    if (m.texts && isText(m.texts.plain) && isText(m.texts.markdown))
      return [
        { id: m.id, headline: m.headline, desk, texts: { plain: m.texts.plain, markdown: m.texts.markdown }, ...items },
      ];
    if (isText(m.markdown))
      return [{ id: m.id, headline: m.headline, desk, texts: { plain: m.markdown, markdown: m.markdown } }];
    return [];
  });
}

const isItemId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

// The ids of the items behind a point or a storyline, out of their keys: a daily report's key is the id ("123"), a weekly's has the
// daily report before it ("45/123"). Each once; a key of another shape is left out.
export const itemIds = (keys: string[]): number[] => [
  ...new Set(keys.map((k) => Number(k.slice(k.lastIndexOf('/') + 1))).filter(isItemId)),
];

// What is reported when a person marks, copies, downloads or draws a point or storyline (POST /reader-actions): which one, as it read,
// and the items behind it.
export const actionOf = (action: ReaderAction['action'], m: Marked): ReaderAction => ({
  action,
  target: m.id.slice(0, 200),
  headline: m.headline.slice(0, 500),
  desk: m.desk.slice(0, 100),
  items: (m.items ?? []).slice(0, 2000),
});

// What a point or storyline is, as the pages write it in `data-report` on its element: what ReportReading reports when a source of it
// is opened or it is unfolded.
export const reportOf = (id: string, headline: string, desk: string, items: number[]): string =>
  JSON.stringify({
    target: id.slice(0, 200),
    headline: headline.slice(0, 500),
    desk: desk.slice(0, 100),
    items: items.slice(0, 2000),
  });

// Marking an item that is already marked unmarks it. New marks go last, so the file follows the order they were marked in.
export function toggleMarked(list: Marked[], item: Marked): Marked[] {
  return list.some((m) => m.id === item.id) ? list.filter((m) => m.id !== item.id) : [...list, item];
}

// A daily point has an id that starts with "day:"; anything else is a weekly storyline (its id starts with the page's path).
export const isDaily = (m: Marked) => m.id.startsWith('day:');

// The day an item is from, out of its id: a daily point's date ("day:2026-11-24:p1"), a weekly storyline's last day
// ("/digest/week/2026-11-28:nuclear.1", the week's end); null for an id of another shape.
export const markedDate = (m: Marked): string | null =>
  /^day:(\d{4}-\d{2}-\d{2}):/.exec(m.id)?.[1] ?? /\/week\/(\d{4}-\d{2}-\d{2}):/.exec(m.id)?.[1] ?? null;

// A stretch of days, both included (YYYY-MM-DD: the strings compare as the days do).
export type Period = { first: string; last: string };

// The marked ones from a period: a daily point of one of its days, a weekly storyline of a week that ends in it.
export const inPeriod = (list: Marked[], p: Period): Marked[] =>
  list.filter((m) => {
    const date = markedDate(m);
    return date !== null && date >= p.first && date <= p.last;
  });

// Only the weekly storylines, or only the daily points, of a list.
export const onlyKind = (list: Marked[], kind: 'weekly' | 'daily') =>
  list.filter((m) => isDaily(m) === (kind === 'daily'));

// How many of each, for the bar: "3 weekly · 2 daily".
export function markedSplit(list: Marked[]): string {
  const daily = list.filter(isDaily).length;
  const weekly = list.length - daily;
  return [weekly > 0 && `${weekly} weekly`, daily > 0 && `${daily} daily`].filter(Boolean).join(' · ');
}

// The threats in the order the desks are defined (TOPIC_SCOPES in analyze/config.ts), by the names the pages show. Any other desk (a
// country) comes after them, alphabetically, and what has no desk, or "Other", last.
const THREAT_ORDER = [
  'AI',
  'Military',
  'Nuclear',
  'Cyber',
  'Biosecurity',
  'Disasters',
  'Finance',
  'Extremism',
  'Disinformation',
];
const OTHER = 'Other';

// The marked items grouped by threat, each group in the order marked.
export function threatGroups(list: Marked[]): { desk: string; items: Marked[] }[] {
  const groups = new Map<string, Marked[]>();
  for (const m of list) {
    const desk = m.desk || OTHER;
    groups.set(desk, [...(groups.get(desk) ?? []), m]);
  }
  const rank = (desk: string) => (desk === OTHER ? 2 : THREAT_ORDER.includes(desk) ? 0 : 1);
  return [...groups.entries()]
    .sort(
      ([a], [b]) =>
        rank(a) - rank(b) || (rank(a) === 0 ? THREAT_ORDER.indexOf(a) - THREAT_ORDER.indexOf(b) : a.localeCompare(b)),
    )
    .map(([desk, items]) => ({ desk, items }));
}

// All marked items as one file: a title, then one heading per threat with its items, each as it was written, in the order marked,
// a rule (---) between the items of a threat.
export function joinMarked(list: Marked[], today: string, format: ExportFormat): string {
  const parts = [`# Marked items\n\n${plural(list.length, 'item', 'items')} from the Sentinel digest, ${today}.\n`];
  for (const g of threatGroups(list))
    parts.push(`## ${g.desk}\n\n${g.items.map((m) => m.texts[format].trimEnd() + '\n').join('\n---\n\n')}`);
  return parts.join('\n');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const markedFileName = (today: string, only?: 'weekly' | 'daily') =>
  `sentinel-marked-${only ? `${only}-` : ''}${today}.md`;

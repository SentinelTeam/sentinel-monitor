// The digest read by source instead of by point: the same items of the report, grouped by where they come from, so a reader can see
// what a small source (a Chinese feed, 4chan, Hacker News) contributed that day. Worked out from the report as stored: no query.
import { sourceGroupKey } from '../../api/lib/source-group';
import { storylineItems } from '../../api/weekly-digests/by-source';
import * as f from '../lib/format';

type ItemIn = { source: string; importance: number; publishedAt: string };
type ReportIn<I> = {
  sections: { label: string; points: { id: string; headline: string; items: string[] }[] }[];
  items: Record<string, I | undefined>;
};

// A news item's group is its feed; tweets, Reddit and 4chan are one group each (the account, subreddit or board is on the item's row).
// The rule is the API's (api/lib/source-group.ts), which finds the items of one group with it; the name is the page's.
export function sourceGroup(source: string): { key: string; label: string } {
  const key = sourceGroupKey(source);
  return { key, label: key === source ? f.sourceName(source) : key };
}

// The kept items of the day that the report does not have (GET /digests/:date/kept), without any the report does have: a report
// made again for a past day can hold an item that an earlier one already had.
export function leftOut<K extends { id: string }>(report: { items: Record<string, unknown> }, kept: K[]): K[] {
  return kept.filter((k) => !(k.id in report.items));
}

export type SourceCount = { key: string; label: string; count: number; left: number };

// The groups of a report with how many items each has (`count`), and how many more were kept that day and left out of the report
// (`left`): a source can have only those. In alphabetical order: a source is always in the same place, and the large ones do not
// push the small ones down.
export function sourceGroups<I extends ItemIn>(report: ReportIn<I>, left: { source: string }[] = []): SourceCount[] {
  const groups = new Map<string, SourceCount>();
  const add = (source: string, field: 'count' | 'left') => {
    const g = sourceGroup(source);
    const seen = groups.get(g.key) ?? { ...g, count: 0, left: 0 };
    seen[field]++;
    groups.set(g.key, seen);
  };
  for (const item of Object.values(report.items)) if (item) add(item.source, 'count');
  for (const item of left) add(item.source, 'left');
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

// The left-out items of one group, in the order they came (most important first).
export const leftOutOfSource = <K extends { source: string }>(left: K[], key: string): K[] =>
  left.filter((k) => sourceGroup(k.source).key === key);

const byImportance = <R extends { item: ItemIn }>(a: R, b: R) =>
  b.item.importance - a.item.importance || Date.parse(b.item.publishedAt) - Date.parse(a.item.publishedAt);

// The sources of a weekly with how many items each has, in alphabetical order. The items of one are asked of the API when it is
// chosen (GET /weekly-digests/:date/items), which walks the weekly the same way (storylineItems), so the counts match its lists.
export function weeklySources<I extends { key: string; source: string }>(
  weekly: Parameters<typeof storylineItems<I>>[0],
): SourceCount[] {
  const groups = new Map<string, SourceCount>();
  for (const { item } of storylineItems(weekly)) {
    const g = sourceGroup(item.source);
    const seen = groups.get(g.key) ?? { ...g, count: 0, left: 0 };
    seen.count++;
    groups.set(g.key, seen);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

// The items of one source under the desks of the page, as the page without a source is laid out: the desks in the page's order
// (`order`, their labels), each with its items in the order they came. A desk the page does not name goes last.
export function byDesk<R extends { point: { desk: string } }>(
  rows: R[],
  order: string[],
): { desk: string; rows: R[] }[] {
  const desks = new Map<string, R[]>();
  for (const r of rows) desks.set(r.point.desk, [...(desks.get(r.point.desk) ?? []), r]);
  const at = (desk: string) => (order.includes(desk) ? order.indexOf(desk) : order.length);
  return [...desks].map(([desk, rows]) => ({ desk, rows })).sort((a, b) => at(a.desk) - at(b.desk));
}

// Every item of a report once, with the point it sits in (an item behind two points goes to the first).
export function reportItems<I extends ItemIn>(
  report: ReportIn<I>,
): { id: string; item: I; point: { id: string; headline: string; desk: string } }[] {
  const out: { id: string; item: I; point: { id: string; headline: string; desk: string } }[] = [];
  const seen = new Set<string>();
  for (const s of report.sections)
    for (const p of s.points)
      for (const id of p.items) {
        const item = report.items[id];
        if (!item || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, item, point: { id: p.id, headline: p.headline, desk: s.label } });
      }
  return out;
}

// The items of one group, most important first (then newest), each with the point it sits in.
export function itemsOfSource<I extends ItemIn>(
  report: ReportIn<I>,
  key: string,
): { id: string; item: I; point: { id: string; headline: string; desk: string } }[] {
  return reportItems(report)
    .filter((x) => sourceGroup(x.item.source).key === key)
    .sort(byImportance);
}

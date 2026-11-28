// The digest read by source instead of by point: the same items of the report, grouped by where they come from, so a reader can see
// what a small source (a Chinese feed, 4chan, Hacker News) contributed that day. Worked out from the report as stored: no query.
import * as f from '../lib/format';

type ItemIn = { source: string; importance: number; publishedAt: string };
type ReportIn<I> = {
  sections: { label: string; points: { id: string; headline: string; items: string[] }[] }[];
  items: Record<string, I | undefined>;
};

// A news item's group is its feed; tweets, Reddit and 4chan are one group each (the account, subreddit or board is on the item's row).
export function sourceGroup(source: string): { key: string; label: string } {
  const kind = f.sourceKind(source);
  return kind === 'news' ? { key: source, label: f.sourceName(source) } : { key: kind, label: kind };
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

// The weekly report read by source. A weekly is made of storylines, each built from daily points, each with its items: this gives
// the groups of the week and, for each, its items (most important first, then newest) with the storyline they sit in. An item
// behind two storylines is listed once, under the first.
type WeeklyIn<I> = {
  sections: {
    label: string;
    storylines: { id: string; headline: string; points: { digestId: number; pointId: string }[] }[];
  }[];
  points: Record<string, { items: I[] } | undefined>;
};
export function weeklyBySource<I extends ItemIn & { key: string }>(
  weekly: WeeklyIn<I>,
): {
  groups: SourceCount[];
  lists: Record<string, { id: string; item: I; point: { id: string; headline: string; desk: string } }[]>;
} {
  const lists: Record<string, { id: string; item: I; point: { id: string; headline: string; desk: string } }[]> = {};
  const labels = new Map<string, string>();
  const seen = new Set<string>();
  for (const s of weekly.sections)
    for (const l of s.storylines)
      for (const p of l.points)
        for (const item of weekly.points[`${p.digestId}/${p.pointId}`]?.items ?? []) {
          if (seen.has(item.key)) continue;
          seen.add(item.key);
          const g = sourceGroup(item.source);
          labels.set(g.key, g.label);
          (lists[g.key] ??= []).push({ id: item.key, item, point: { id: l.id, headline: l.headline, desk: s.label } });
        }
  for (const list of Object.values(lists)) list.sort(byImportance);
  const groups = [...labels].map(([key, label]) => ({ key, label, count: lists[key]!.length, left: 0 }));
  return { groups: groups.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' })), lists };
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

// The items of one group, most important first (then newest), each with the point it sits in.
export function itemsOfSource<I extends ItemIn>(
  report: ReportIn<I>,
  key: string,
): { id: string; item: I; point: { id: string; headline: string; desk: string } }[] {
  const out: { id: string; item: I; point: { id: string; headline: string; desk: string } }[] = [];
  const seen = new Set<string>();
  for (const s of report.sections)
    for (const p of s.points)
      for (const id of p.items) {
        const item = report.items[id];
        if (!item || seen.has(id) || sourceGroup(item.source).key !== key) continue;
        seen.add(id);
        out.push({ id, item, point: { id: p.id, headline: p.headline, desk: s.label } });
      }
  return out.sort(byImportance);
}

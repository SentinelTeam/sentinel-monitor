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

// The groups of a report with how many items each has, in alphabetical order: a source is always in the same place, and the large
// ones do not push the small ones down.
export function sourceGroups<I extends ItemIn>(report: ReportIn<I>): { key: string; label: string; count: number }[] {
  const groups = new Map<string, { key: string; label: string; count: number }>();
  for (const item of Object.values(report.items)) {
    if (!item) continue;
    const g = sourceGroup(item.source);
    const seen = groups.get(g.key);
    if (seen) seen.count++;
    else groups.set(g.key, { ...g, count: 1 });
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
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
  return out.sort(
    (a, b) => b.item.importance - a.item.importance || Date.parse(b.item.publishedAt) - Date.parse(a.item.publishedAt),
  );
}

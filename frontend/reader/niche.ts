// The smaller sources: the ones a report ranked by importance tends to crowd out, and the ones that say something the large news
// feeds do not. A digest shows them as desks of their own, one per family, before the desks by topic: the same points (daily) or
// storylines (weekly), chosen by where they come from. Worked out from what the page already has: no query, no model call.
import { sourceGroupKey } from '../../api/lib/source-group';

// A family is shown as one desk. Its sources are groups (api/lib/source-group.ts): a feed's origin, or "4chan" for every board.
export const NICHE_FAMILIES = [
  {
    key: 'chinese',
    label: 'Chinese outlets',
    sources: ['rss:scmp-china', 'rss:rfi-chinese', 'rss:bbc-chinese', 'rss:ecns', 'gmw'],
  },
  { key: 'boards', label: 'Boards and forums', sources: ['4chan', 'hn', 'lesswrong', 'ea-forum'] },
  { key: 'reference', label: 'Papers and current events', sources: ['arxiv', 'wikinews'] },
];

// How many items a family's desk is built from, and how many of one source at most, so a busy feed cannot fill it. The daily shows
// each point in full, the weekly a line per storyline, so the weekly takes more.
export const NICHE = {
  daily: { max: 8, perSource: 3 },
  weekly: { max: 20, perSource: 6 },
};

type Ranked = { source: string; importance: number; publishedAt: string; url?: string | null };
const better = (a: Ranked, b: Ranked) =>
  b.importance - a.importance || Date.parse(b.publishedAt) - Date.parse(a.publishedAt);

// The items of some sources that a desk is built from. Every source that has anything gets its best item in before any gets a
// second one; among those of a round, the most important first. An article collected twice (the same address) counts once. The
// result is in order of importance (then newest).
export function pickFrom<R>(
  rows: R[],
  of: (row: R) => Ranked,
  sources: string[],
  opts: { max: number; perSource: number },
): R[] {
  const bySource = new Map<string, R[]>();
  const addresses = new Set<string>();
  for (const row of rows) {
    const { source, url } = of(row);
    const key = sourceGroupKey(source);
    if (!sources.includes(key)) continue;
    if (url && addresses.has(url)) continue;
    if (url) addresses.add(url);
    bySource.set(key, [...(bySource.get(key) ?? []), row]);
  }
  const lists = [...bySource.values()].map((list) => list.sort((a, b) => better(of(a), of(b))));
  const picked: R[] = [];
  for (let round = 0; round < opts.perSource && picked.length < opts.max; round++) {
    const ofRound = lists.flatMap((list) => list.slice(round, round + 1)).sort((a, b) => better(of(a), of(b)));
    picked.push(...ofRound.slice(0, opts.max - picked.length));
  }
  return picked.sort((a, b) => better(of(a), of(b)));
}

// Each family with the items its desk is built from; a family with none is left out.
export function nicheFamilies<R>(
  rows: R[],
  of: (row: R) => Ranked,
  opts: { max: number; perSource: number },
): { key: string; label: string; rows: R[] }[] {
  return NICHE_FAMILIES.map((fam) => ({
    key: fam.key,
    label: fam.label,
    rows: pickFrom(rows, of, fam.sources, opts),
  })).filter((fam) => fam.rows.length > 0);
}

// The picked items by the point or storyline they sit in, in the order of its best item: what a family's desk lists. An item in
// no point (kept, and left out of the report) has no place and is not here.
export function byPlace<R>(rows: R[], placeOf: (row: R) => string | undefined): { place: string; rows: R[] }[] {
  const places = new Map<string, R[]>();
  for (const row of rows) {
    const place = placeOf(row);
    if (place !== undefined) places.set(place, [...(places.get(place) ?? []), row]);
  }
  return [...places].map(([place, rows]) => ({ place, rows }));
}

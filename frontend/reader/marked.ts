// Items an analyst has marked to download together. They live in the browser (localStorage), so they follow the analyst across the
// Daily, Weekly and AI pages but not across devices. Each mark keeps the item's markdown as it was when marked, so "download all"
// works on any page, not only the one the item came from.
// This file is plain functions; the storage and the React hook are in markedStore.ts.

export type Marked = { id: string; headline: string; markdown: string };

// What was stored, read defensively: a hand-edited or older value must not break a page.
export function parseMarked(raw: string | null): Marked[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.filter(
    (m): m is Marked =>
      !!m && typeof m.id === 'string' && typeof m.headline === 'string' && typeof m.markdown === 'string',
  );
}

// Marking an item that is already marked unmarks it. New marks go last, so the file follows the order they were marked in.
export function toggleMarked(list: Marked[], item: Marked): Marked[] {
  return list.some((m) => m.id === item.id) ? list.filter((m) => m.id !== item.id) : [...list, item];
}

// A daily point has an id that starts with "day:"; anything else is a weekly storyline (its id starts with the page's path).
export const isDaily = (m: Marked) => m.id.startsWith('day:');

// Only the weekly storylines, or only the daily points, of a list.
export const onlyKind = (list: Marked[], kind: 'weekly' | 'daily') =>
  list.filter((m) => isDaily(m) === (kind === 'daily'));

// How many of each, for the bar: "3 weekly · 2 daily".
export function markedSplit(list: Marked[]): string {
  const daily = list.filter(isDaily).length;
  const weekly = list.length - daily;
  return [weekly > 0 && `${weekly} weekly`, daily > 0 && `${daily} daily`].filter(Boolean).join(' · ');
}

// All marked items as one markdown file: a title, then the weekly storylines and the daily points under a heading each, every item
// as it was written, in the order marked. The two are written differently (a storyline groups its sources by day), so they are not mixed.
export function joinMarked(list: Marked[], today: string): string {
  const weekly = list.filter((m) => !isDaily(m));
  const daily = list.filter(isDaily);
  const counts = [
    weekly.length > 0 && plural(weekly.length, 'weekly storyline', 'weekly storylines'),
    daily.length > 0 && plural(daily.length, 'daily point', 'daily points'),
  ]
    .filter(Boolean)
    .join(', ');
  const parts = [
    `# Marked items\n\n${plural(list.length, 'item', 'items')} (${counts}), from the Sentinel digest, ${today}.\n`,
  ];
  for (const [title, group] of [
    ['Weekly storylines', weekly],
    ['Daily points', daily],
  ] as const) {
    if (group.length === 0) continue;
    parts.push(`## ${title}\n\n` + group.map((m) => m.markdown.trimEnd() + '\n').join('\n---\n\n'));
  }
  return parts.join('\n');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const markedFileName = (today: string, only?: 'weekly' | 'daily') =>
  `sentinel-marked-${only ? `${only}-` : ''}${today}.md`;

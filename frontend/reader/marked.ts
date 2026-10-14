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
  return data.filter((m): m is Marked => !!m && typeof m.id === 'string' && typeof m.headline === 'string' && typeof m.markdown === 'string');
}

// Marking an item that is already marked unmarks it. New marks go last, so the file follows the order they were marked in.
export function toggleMarked(list: Marked[], item: Marked): Marked[] {
  return list.some((m) => m.id === item.id) ? list.filter((m) => m.id !== item.id) : [...list, item];
}

// All marked items as one markdown file: a title, then each item as it was written, with a rule between them.
export function joinMarked(list: Marked[], today: string): string {
  const head = `# Marked items\n\n${list.length} ${list.length === 1 ? 'item' : 'items'}, from the Sentinel digest, ${today}.\n`;
  return [head, ...list.map((m) => m.markdown.trimEnd() + '\n')].join('\n---\n\n');
}

export const markedFileName = (today: string) => `sentinel-marked-${today}.md`;

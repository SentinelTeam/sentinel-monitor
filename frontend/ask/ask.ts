// Showing the answer of an ask: its text is paragraphs and "- " lines, with "[t123]" marking the tweet behind a sentence.

export type Block = { kind: 'p' | 'ul'; lines: string[] };
export type Part = { text: string } | { cite: string };

// Blank lines separate blocks; a block whose lines all start with "- " is a list.
export function blocksOf(summary: string): Block[] {
  return summary
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((lines) => lines.length)
    .map((lines) =>
      lines.every((l) => l.startsWith('- '))
        ? { kind: 'ul', lines: lines.map((l) => l.slice(2)) }
        : { kind: 'p', lines: [lines.join(' ')] },
    );
}

// A line cut into plain text and the tweets it cites.
export function partsOf(line: string): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const m of line.matchAll(/\[(t\d+)\]/g)) {
    if (m.index! > last) parts.push({ text: line.slice(last, m.index) });
    parts.push({ cite: m[1]! });
    last = m.index! + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  return parts;
}

// The number a tweet gets in the text: the order in which the summary first cites it, from 1.
export function citationNumbers(summary: string): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const m of summary.matchAll(/\[(t\d+)\]/g)) if (!numbers.has(m[1]!)) numbers.set(m[1]!, numbers.size + 1);
  return numbers;
}

export const isLive = (status: string) => status === 'queued' || status === 'filtering' || status === 'summarizing';

export const STATUS_TEXT: Record<string, string> = {
  queued: 'waiting for the worker',
  filtering: 'judging the tweets',
  summarizing: 'writing the answer',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
};

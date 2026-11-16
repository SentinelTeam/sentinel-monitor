// Showing the answer of an event lookup: its text is "## " headings, paragraphs and "- " lines, with "[n12]" marking the item behind a sentence.

export type LookupBlock = { kind: 'h' | 'p' | 'ul'; lines: string[] };
export type CiteLine = { text: string } | { cite: string };

// Heading lines, runs of "- " lines (a list), and the other lines joined into a paragraph that ends at a blank line.
export function lookupBlocks(summary: string): LookupBlock[] {
  const blocks: LookupBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', lines: [para.join(' ')] });
    if (list.length) blocks.push({ kind: 'ul', lines: list });
    para = [];
    list = [];
  };
  for (const raw of summary.split('\n')) {
    const line = raw.trim();
    if (!line) flush();
    else if (line.startsWith('## ')) {
      flush();
      blocks.push({ kind: 'h', lines: [line.slice(3).trim()] });
    } else if (line.startsWith('- ')) {
      if (para.length) flush();
      list.push(line.slice(2));
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return blocks;
}

// n item of ours, w a web page, d what a person wrote in a discussion (research reports cite all three; a lookup's answer has only items)
const CITE = /\[([ncptxwd]\d+)\]/g;

// A line cut into plain text and the items it cites.
export function citeParts(line: string): CiteLine[] {
  const parts: CiteLine[] = [];
  let last = 0;
  for (const m of line.matchAll(CITE)) {
    if (m.index! > last) parts.push({ text: line.slice(last, m.index) });
    parts.push({ cite: m[1]! });
    last = m.index! + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  return parts;
}

// The number an item gets in the text: the order in which the answer first cites it, from 1.
export function citeNumbers(summary: string): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const m of summary.matchAll(CITE)) if (!numbers.has(m[1]!)) numbers.set(m[1]!, numbers.size + 1);
  return numbers;
}

// The items the answer cites, in the order it numbers them, and all the others, in the order given (newest first). What the answer rests on is
// read first; the rest stays available to see what the search found and the model left out.
export function splitItems<T extends { key: string; cited: boolean }>(
  items: T[],
  numbers: Map<string, number>,
): { used: T[]; others: T[] } {
  const used = items.filter((i) => i.cited).sort((a, b) => (numbers.get(a.key) ?? 0) - (numbers.get(b.key) ?? 0));
  return { used, others: items.filter((i) => !i.cited) };
}

export const isLookupLive = (status: string) => status === 'queued' || status === 'working';

export const LOOKUP_STATUS_TEXT: Record<string, string> = {
  queued: 'waiting for the worker',
  working: 'searching and writing the answer',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
};

export const KIND_LABEL: Record<string, string> = {
  news_article: 'News',
  reddit_post: 'Reddit post',
  reddit_comment: 'Reddit comment',
  tweet: 'Tweet',
  chan_post: '4chan',
};

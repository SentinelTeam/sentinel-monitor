// The story page's history: items by day, oldest first, with comments from one Reddit thread on one day
// collapsed into a single entry. Times and labels are formatted here (on the server) so the page can't
// render them differently in the browser.
import type { StoryItem } from '../../api/contract';
import * as f from '../lib/format';

export interface HistoryLine {
  key: string;
  time: string; // 21:07
  restatement: boolean;
  note: string; // what the item added; the item's own text when there's no note
  unverified: boolean; // the note itself says the claim is unverified (not a claim check)
  source: string;
  kind: string;
  headline: string | null; // the item's text, when the note is shown instead
  url: string | null;
}

export type HistoryEntry =
  | ({ type: 'item' } & HistoryLine)
  | {
      type: 'thread';
      key: string;
      time: string;
      source: string;
      title: string;
      url: string | null;
      comments: HistoryLine[];
    };

export interface HistoryDay {
  date: string; // YYYY-MM-DD (UTC)
  label: string; // 4 OCT
  entries: HistoryEntry[];
}

const HEADLINE_MAX = 140;
const REMOVED = /^\[\s*(removed|deleted)/i;

export function historyDays(items: StoryItem[]): HistoryDay[] {
  const byDay = new Map<string, StoryItem[]>();
  for (const i of items) {
    const day = i.publishedAt.slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), i]);
  }

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, dayItems]) => {
      const sorted = dayItems.slice().sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
      // Evidence comments per thread; a thread with one comment that day stays a plain item.
      const threads = new Map<string, StoryItem[]>();
      for (const i of sorted)
        if (i.thread && i.role === 'evidence') threads.set(i.thread.id, [...(threads.get(i.thread.id) ?? []), i]);

      const entries: HistoryEntry[] = [];
      for (const i of sorted) {
        const group = i.thread && i.role === 'evidence' ? threads.get(i.thread.id) : undefined;
        if (!group || group.length < 2) {
          entries.push({ type: 'item', ...line(i) });
        } else if (group[0] === i) {
          const usable = i.thread!.title && !REMOVED.test(i.thread!.title) ? i.thread!.title : null;
          entries.push({
            type: 'thread',
            key: `thread:${i.thread!.id}:${date}`,
            time: f.time(i.publishedAt),
            source: f.sourceName(i.source),
            title: usable ?? 'Comments on a post that was removed or has no title',
            url: i.thread!.url,
            comments: group.map(line),
          });
        }
      }
      return { date, label: f.dayLabel(date), entries };
    });
}

function line(i: StoryItem): HistoryLine {
  const text = i.text.replace(/\s+/g, ' ').trim();
  return {
    key: i.id,
    time: f.time(i.publishedAt),
    restatement: i.role === 'restatement',
    note: i.note ?? text,
    unverified: !!i.note && /\bunverified\b/i.test(i.note),
    source: f.sourceName(i.source),
    kind: f.ITEM_KIND_LABEL[i.kind],
    headline: i.note ? (text.length > HEADLINE_MAX ? `${text.slice(0, HEADLINE_MAX - 1)}…` : text) : null,
    url: i.url,
  };
}

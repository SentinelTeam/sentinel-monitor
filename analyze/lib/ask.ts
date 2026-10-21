// The parts of an ask that need no database: what it costs, what is sent to the models, and checking what comes back.
import { z } from 'zod';
import { ASK } from '../config';
import { clip, type Item } from '../items';

// What an ask of `total` tweets is expected to cost: one filter call per batch, and one summary.
export function estimateUsd(total: number): number {
  return (
    Math.round((Math.ceil(total / ASK.batch) * ASK.filterCallUsd + (total > 0 ? ASK.summaryUsd : 0)) * 10_000) / 10_000
  );
}

export const FilterAnswer = z.strictObject({
  labels: z.array(z.strictObject({ id: z.string(), pass: z.boolean(), reason: z.string() })),
});
export const SummaryAnswer = z.strictObject({ summary: z.string().min(1) });

const day = (d: Date) => d.toISOString().slice(0, 10);

// "[t123] @author · 2026-10-14" and the text, one tweet after another.
export function renderTweets(items: Item[], reasons?: Map<string, string>): string {
  return items
    .map((i) => {
      const lines = [
        `[${i.key}] ${i.source} · ${day(i.publishedAt)}${i.lang && i.lang !== 'en' ? ` · lang ${i.lang}` : ''}`,
      ];
      const reason = reasons?.get(i.key);
      if (reason) lines.push(`WHY IT PASSED: ${reason}`);
      lines.push(`TEXT: ${clip(i.text, ASK.tweetChars)}`);
      return lines.join('\n');
    })
    .join('\n\n');
}

// The summary as the model wrote it, with every [t123] marker that does not name a tweet we sent taken out. Returns the text and the
// keys it cites, in the order they first appear.
export function cleanCitations(summary: string, offered: Set<string>): { text: string; cited: string[] } {
  const cited: string[] = [];
  const text = summary
    .replace(/\[(t\d+)\]/g, (whole, key: string) => {
      if (!offered.has(key)) return '';
      if (!cited.includes(key)) cited.push(key);
      return whole;
    })
    .replace(/[ \t]+([.,;:!?])/g, '$1') // a removed marker leaves a space before the punctuation
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text, cited };
}

// How many of the passed tweets one summary reads, and the sentence that tells the model (and so the reader) when some are left out.
export function summaryNote(passed: number): string {
  return passed > ASK.summaryMax
    ? `${passed} tweets passed; you are shown the newest ${ASK.summaryMax}. Say in your answer that older ones were left out.`
    : `${passed} tweets passed; you are shown all of them.`;
}

// The ASKS lines of `pnpm analyze:status`: the asks by status, the ones still running with how far they are, and why recent ones failed.
export function describeAsks(
  byStatus: { status: string; n: number }[],
  live: { id: number; status: string; processed: number; total: number }[],
  failed: { id: number; error: string | null }[],
): string[] {
  if (!byStatus.length) return ['ASKS    none yet'];
  const order = ['queued', 'filtering', 'summarizing', 'done', 'failed', 'cancelled'];
  const n = new Map(byStatus.map((r) => [r.status, r.n]));
  const lines = [
    'ASKS    ' +
      order
        .filter((s) => n.has(s))
        .map((s) => `${s} ${n.get(s)!.toLocaleString('en-US')}`)
        .join(' · '),
  ];
  if (live.length)
    lines.push(
      '        running: ' +
        live
          .map((a) => `#${a.id} ${a.status} ${a.processed.toLocaleString('en-US')}/${a.total.toLocaleString('en-US')}`)
          .join(' · '),
    );
  if (failed.length)
    lines.push('        failed lately: ' + failed.map((a) => `#${a.id} ${a.error ?? '(no error)'}`).join(' | '));
  if (live.some((a) => a.status === 'queued'))
    lines.push('        a queued ask waits for the worker: is the `asks` service running? (make logs s=asks)');
  return lines;
}

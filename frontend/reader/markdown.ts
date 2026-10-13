// A digest point as markdown, for pasting into notes or a message: the headline, the text, then every source as a link.
import type { Digest } from '../../api/contract';
import * as f from '../lib/format';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];

export function pointMarkdown(point: Point, items: Report['items'], desk: string): string {
  const sources = point.items.map((id) => items[id]).filter((it) => it !== undefined)
    .sort((a, b) => b.importance - a.importance);
  const lines = [`### ${point.headline}`, '', `*${desk}*`, '', point.text];
  if (sources.length > 0) {
    lines.push('', 'Sources:');
    for (const it of sources) {
      const title = (it.title || it.summary.slice(0, 100)).replace(/\s+/g, ' ').trim();
      const link = it.url ? `[${title}](${it.url})` : title;
      const where = `${f.sourceName(it.source)}, ${f.ITEM_KIND_LABEL[it.kind]}, ${f.dayMonthTime(it.publishedAt)} UTC`;
      lines.push(`- ${link} (${where})${it.discussionUrl ? ` · [discussion](${it.discussionUrl})` : ''}`);
    }
  }
  return lines.join('\n') + '\n';
}

// Digest text as markdown, for pasting into notes or a message or saving as a file: the headline, the text, then every source as a
// link. The daily page writes a point, the weekly pages write a storyline with the daily points behind it.
import type { Digest, WeeklyDigest } from '../../api/contract';
import * as f from '../lib/format';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];
type Storyline = WeeklyDigest['report']['sections'][number]['storylines'][number];

// What a source line needs; a daily item and a weekly source both have it.
type Source = {
  kind: keyof typeof f.ITEM_KIND_LABEL;
  source: string;
  title: string;
  url: string | null;
  discussionUrl?: string | null;
  publishedAt: string;
};

function sourceLine(it: Source): string {
  const title = it.title.replace(/\s+/g, ' ').trim();
  const link = it.url ? `[${title}](${it.url})` : title;
  const where = `${f.sourceName(it.source)}, ${f.ITEM_KIND_LABEL[it.kind]}, ${f.dayMonthTime(it.publishedAt)} UTC`;
  return `- ${link} (${where})${it.discussionUrl ? ` · [discussion](${it.discussionUrl})` : ''}`;
}

export function pointMarkdown(point: Point, items: Report['items'], desk: string): string {
  const sources = point.items
    .map((id) => items[id])
    .filter((it) => it !== undefined)
    .sort((a, b) => b.importance - a.importance);
  const lines = [`### ${point.headline}`, '', `*${desk}*`, '', point.text];
  if (sources.length > 0) {
    lines.push('', 'Sources:');
    for (const it of sources) lines.push(sourceLine({ ...it, title: it.title || it.summary.slice(0, 100) }));
  }
  return lines.join('\n') + '\n';
}

// A weekly storyline: its headline, desk, severity and days, the text, then the sources grouped under the daily point they come from.
export function storylineMarkdown(l: Storyline, points: WeeklyDigest['points'], desk: string): string {
  const facts = [
    desk,
    l.severity ? `severity ${l.severity}` : '',
    l.dates.map(f.dayMonth).join(' · '),
    ...(l.regions ?? []),
  ].filter(Boolean);
  const lines = [`### ${l.headline}`, '', `*${facts.join(' · ')}*`, '', l.text];
  const behind = l.points.flatMap((p) => points[`${p.digestId}/${p.pointId}`] ?? []);
  if (behind.some((p) => p.items.length > 0)) {
    lines.push('', 'Sources:');
    for (const p of behind) {
      if (p.items.length === 0) continue;
      lines.push('', `**${p.headline}** (${f.dayMonth(p.date)})`, '');
      for (const it of p.items) lines.push(sourceLine(it));
    }
  }
  return lines.join('\n') + '\n';
}

// A file name from a headline: "Iran's talks stall, again" → "irans-talks-stall-again.md".
export function markdownFileName(headline: string): string {
  const slug = headline
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'digest'}.md`;
}

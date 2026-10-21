'use client';
// Settings → Export: plain text or markdown for "copy as markdown", "download .md" and "copy all". The choice is kept in this browser
// (reader/exportFormatStore.ts). The example is written by the same code as the real copy, so it cannot drift from it.
import type { Digest } from '../../api/contract';
import { setExportFormat, useExportFormat } from '../reader/exportFormatStore';
import { pointMarkdown, type ExportFormat } from '../reader/markdown';

type Report = Digest['report'];

const SAMPLE_ITEMS = {
  a: {
    kind: 'news_article',
    source: 'rss:bbc',
    title: 'A source title',
    url: 'https://example.com/story',
    discussionUrl: null,
    publishedAt: '2026-10-14T14:32:00.000Z',
    importance: 8,
    summary: '',
  },
  b: {
    kind: 'reddit_comment',
    source: 'r/law',
    title: 'Another source title',
    url: 'https://www.reddit.com/r/law/comments/example',
    discussionUrl: null,
    publishedAt: '2026-10-14T14:15:00.000Z',
    importance: 6,
    summary: '',
  },
} as unknown as Report['items'];
const SAMPLE_POINT = {
  id: 'p1',
  headline: 'A headline',
  text: 'What happened, in a few sentences.',
  items: ['a', 'b'],
} as unknown as Report['sections'][number]['points'][number];

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: 'plain', label: 'Plain text' },
  { value: 'markdown', label: 'Markdown' },
];

export function ExportSettings() {
  const format = useExportFormat();
  return (
    <section aria-label="Export">
      <div className="head-title">
        <h2 className="st-title">Export</h2>
        <div className="segmented st-views" role="group" aria-label="Format">
          {FORMATS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={format === f.value ? 'on' : ''}
              aria-pressed={format === f.value}
              onClick={() => setExportFormat(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <p className="muted">
        What “copy as markdown”, “download .md” and “copy all” write. Plain text is the old eye of sauron notes: lines
        and bare addresses, easy to edit by hand. Markdown has headings and links. Kept in this browser.
      </p>
      <pre className="st-sample">{pointMarkdown(SAMPLE_POINT, SAMPLE_ITEMS, 'Military', format)}</pre>
    </section>
  );
}

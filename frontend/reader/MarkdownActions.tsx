'use client';
// "mark", "copy as markdown" and "download .md" for one point or storyline. The text is built on the server, in both formats, and
// passed in; the format chosen in Settings → Export decides which one is copied. Marked items are collected in the bar at the bottom
// of the page (MarkedBar).
import { useState } from 'react';
import { copyText, downloadMarkdown } from './files';
import type { ExportFormat } from './markdown';
import { useExportFormat } from './exportFormatStore';
import { toggle, useMarked } from './markedStore';

type State = 'idle' | 'copied' | 'failed';

export function MarkdownActions({
  id,
  headline,
  desk,
  texts,
  fileName,
}: {
  id: string;
  headline: string;
  desk: string;
  texts: Record<ExportFormat, string>;
  fileName: string;
}) {
  const [state, setState] = useState<State>('idle');
  const format = useExportFormat();
  const text = texts[format];
  const what = format === 'plain' ? 'plain text' : 'markdown';
  const marked = useMarked().some((m) => m.id === id);

  async function copy() {
    setState((await copyText(text)) ? 'copied' : 'failed');
    setTimeout(() => setState('idle'), 1800);
  }

  return (
    <span className="dg-actions">
      <label className="dg-copy dg-mark" title="Mark this to download it later with the other marked items">
        <input
          type="checkbox"
          data-action="mark"
          checked={marked}
          onChange={() => toggle({ id, headline, desk, texts })}
        />{' '}
        mark
      </label>
      <button
        type="button"
        data-action="copy"
        className="link dg-copy"
        onClick={copy}
        title={`Copy this and its sources as ${what}`}
      >
        {state === 'copied' ? 'copied ✓' : state === 'failed' ? 'could not copy' : 'copy as markdown'}
      </button>
      <button
        type="button"
        data-action="download"
        className="link dg-copy"
        onClick={() => downloadMarkdown(text, fileName)}
        title={`Save this and its sources as ${fileName} (${what})`}
      >
        download .md
      </button>
    </span>
  );
}

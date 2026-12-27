'use client';
// "mark", "copy as markdown" and "download .md" for one point or storyline. The text is built on the server, in both formats, and
// passed in; the format chosen in Settings → Export decides which one is copied. Marked items are collected in the bar at the bottom
// of the page (MarkedBar). Only a person who is signed in gets these (SignedIn), and each use is reported with their name (record).
import { useState } from 'react';
import { recordActions } from '../lib/browserApi';
import { copyText, downloadMarkdown } from './files';
import { actionOf, type Marked } from './marked';
import type { ExportFormat } from './markdown';
import { useExportFormat } from './exportFormatStore';
import { toggle, useMarked } from './markedStore';

type State = 'idle' | 'copied' | 'failed';

// Reports what was just done with these points or storylines. It never gets in the way: the mark, the copy or the file is already
// made, and a report that fails is dropped (a session that ran out sends the person to the login, as any call does).
export function record(action: 'mark' | 'unmark' | 'copy' | 'download', list: Marked[]) {
  if (list.length > 0) recordActions(list.map((m) => actionOf(action, m))).catch(() => {});
}

export function MarkdownActions({
  id,
  headline,
  desk,
  texts,
  items,
  fileName,
}: {
  id: string;
  headline: string;
  desk: string;
  texts: Record<ExportFormat, string>;
  items: number[]; // the items behind it (analyzable_items.id)
  fileName: string;
}) {
  const [state, setState] = useState<State>('idle');
  const format = useExportFormat();
  const text = texts[format];
  const what = format === 'plain' ? 'plain text' : 'markdown';
  const marked = useMarked().some((m) => m.id === id);
  const item: Marked = { id, headline, desk, texts, items };

  async function copy() {
    const done = await copyText(text);
    setState(done ? 'copied' : 'failed');
    if (done) record('copy', [item]);
    setTimeout(() => setState('idle'), 1800);
  }

  return (
    <span className="dg-actions">
      <label className="dg-copy dg-mark" title="Mark this to download it later with the other marked items">
        <input
          type="checkbox"
          data-action="mark"
          checked={marked}
          onChange={() => {
            toggle(item);
            record(marked ? 'unmark' : 'mark', [item]);
          }}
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
        onClick={() => {
          downloadMarkdown(text, fileName);
          record('download', [item]);
        }}
        title={`Save this and its sources as ${fileName} (${what})`}
      >
        download .md
      </button>
    </span>
  );
}

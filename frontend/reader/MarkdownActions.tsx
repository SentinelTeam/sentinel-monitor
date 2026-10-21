'use client';
// "mark", "copy as markdown" and "download .md" for one point or storyline. The markdown is built on the server and passed in.
// Marked items are collected in the bar at the bottom of the page (MarkedBar).
import { useState } from 'react';
import { copyText, downloadMarkdown } from './files';
import { toggle, useMarked } from './markedStore';

type State = 'idle' | 'copied' | 'failed';

export function MarkdownActions({
  id,
  headline,
  text,
  fileName,
}: {
  id: string;
  headline: string;
  text: string;
  fileName: string;
}) {
  const [state, setState] = useState<State>('idle');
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
          onChange={() => toggle({ id, headline, markdown: text })}
        />{' '}
        mark
      </label>
      <button
        type="button"
        data-action="copy"
        className="link dg-copy"
        onClick={copy}
        title="Copy this and its sources as markdown"
      >
        {state === 'copied' ? 'copied ✓' : state === 'failed' ? 'could not copy' : 'copy as markdown'}
      </button>
      <button
        type="button"
        data-action="download"
        className="link dg-copy"
        onClick={() => downloadMarkdown(text, fileName)}
        title={`Save this and its sources as ${fileName}`}
      >
        download .md
      </button>
    </span>
  );
}

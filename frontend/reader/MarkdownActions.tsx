'use client';
// "copy" and "download .md" for one point or storyline. The markdown is built on the server and passed in; this only puts it on
// the clipboard or into a file.
import { useState } from 'react';

type State = 'idle' | 'copied' | 'failed';

export function MarkdownActions({ text, fileName }: { text: string; fileName: string }) {
  const [state, setState] = useState<State>('idle');

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = copyWithSelection(text); // navigator.clipboard only exists on https and localhost
    }
    setState(ok ? 'copied' : 'failed');
    setTimeout(() => setState('idle'), 1800);
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <span className="dg-actions">
      <button type="button" className="link dg-copy" onClick={copy} title="Copy this and its sources as markdown">
        {state === 'copied' ? 'copied ✓' : state === 'failed' ? 'could not copy' : 'copy as markdown'}
      </button>
      <button type="button" className="link dg-copy" onClick={download} title={`Save this and its sources as ${fileName}`}>
        download .md
      </button>
    </span>
  );
}

function copyWithSelection(text: string): boolean {
  const box = document.createElement('textarea');
  box.value = text;
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  try {
    return document.execCommand('copy');
  } finally {
    box.remove();
  }
}

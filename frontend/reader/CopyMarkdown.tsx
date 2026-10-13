'use client';
// "Copy as markdown" for one point. The text is built on the server and passed in; this only puts it on the clipboard.
import { useState } from 'react';

type State = 'idle' | 'copied' | 'failed';

export function CopyMarkdown({ text }: { text: string }) {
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

  return (
    <button type="button" className="link dg-copy" onClick={copy} title="Copy this point and its sources as markdown">
      {state === 'copied' ? 'copied ✓' : state === 'failed' ? 'could not copy' : 'copy as markdown'}
    </button>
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

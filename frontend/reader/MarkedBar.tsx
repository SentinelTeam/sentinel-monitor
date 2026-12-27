'use client';
// The bar at the bottom of every page while something is marked: download or copy all the marked items at once, or clear them.
// Only for a person who is signed in, as the controls that mark are (MarkdownActions): each download and copy is reported with their
// name. Marks left in the browser by someone who has since signed out stay there, unseen, until they sign in again.
import { useEffect, useState } from 'react';
import { useExportFormat } from './exportFormatStore';
import { copyText, downloadMarkdown } from './files';
import { record } from './MarkdownActions';
import { joinMarked, markedFileName, markedSplit, onlyKind } from './marked';
import { clearMarked, useMarked } from './markedStore';

export function MarkedBar() {
  const list = useMarked();
  const format = useExportFormat();
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [signedIn, setSignedIn] = useState(false);
  const any = list.length > 0;
  // Asked only when there is something to show; /me answers 401 to a stranger.
  useEffect(() => {
    if (!any) return;
    let live = true;
    fetch('/api/me', { cache: 'no-store' }).then(
      (res) => live && setSignedIn(res.ok),
      () => {},
    );
    return () => void (live = false);
  }, [any]);
  if (!any || !signedIn) return null;
  const today = new Date().toISOString().slice(0, 10);
  const weekly = onlyKind(list, 'weekly');
  const daily = onlyKind(list, 'daily');

  async function copyAll() {
    const done = await copyText(joinMarked(list, today, format));
    setCopied(done ? 'copied' : 'failed');
    if (done) record('copy', list);
    setTimeout(() => setCopied('idle'), 1800);
  }

  return (
    <div className="marked-bar" role="region" aria-label="Marked items">
      <span className="marked-count" title={list.map((m) => m.headline).join('\n')}>
        <span className="mono">{list.length}</span> marked <span className="marked-split">({markedSplit(list)})</span>
      </span>
      <button
        type="button"
        data-action="download-marked"
        className="marked-btn primary"
        onClick={() => {
          downloadMarkdown(joinMarked(list, today, format), markedFileName(today));
          record('download', list);
        }}
      >
        download all (.md)
      </button>
      {weekly.length > 0 &&
        daily.length > 0 &&
        (['weekly', 'daily'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            className="marked-btn"
            onClick={() => {
              downloadMarkdown(joinMarked(onlyKind(list, kind), today, format), markedFileName(today, kind));
              record('download', onlyKind(list, kind));
            }}
          >
            {kind} only
          </button>
        ))}
      <button type="button" className="marked-btn" onClick={copyAll}>
        {copied === 'copied' ? 'copied ✓' : copied === 'failed' ? 'could not copy' : 'copy all'}
      </button>
      <button type="button" className="marked-btn" onClick={clearMarked}>
        clear
      </button>
    </div>
  );
}

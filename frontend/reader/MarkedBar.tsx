'use client';
// The bar at the bottom of every page while something is marked: download or copy all the marked items at once, or clear them.
import { useState } from 'react';
import { useExportFormat } from './exportFormatStore';
import { copyText, downloadMarkdown } from './files';
import { joinMarked, markedFileName, markedSplit, onlyKind } from './marked';
import { clearMarked, useMarked } from './markedStore';

export function MarkedBar() {
  const list = useMarked();
  const format = useExportFormat();
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  if (list.length === 0) return null;
  const today = new Date().toISOString().slice(0, 10);
  const weekly = onlyKind(list, 'weekly');
  const daily = onlyKind(list, 'daily');

  async function copyAll() {
    setCopied((await copyText(joinMarked(list, today, format))) ? 'copied' : 'failed');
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
        onClick={() => downloadMarkdown(joinMarked(list, today, format), markedFileName(today))}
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
            onClick={() =>
              downloadMarkdown(joinMarked(onlyKind(list, kind), today, format), markedFileName(today, kind))
            }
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

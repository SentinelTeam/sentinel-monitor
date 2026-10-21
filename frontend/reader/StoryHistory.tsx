'use client';
// What each item added, oldest first. Restatements are folded by default; threads open on demand.
import { useState } from 'react';
import type { HistoryDay, HistoryLine } from './history';

export function StoryHistory({
  days,
  evidence,
  restatements,
}: {
  days: HistoryDay[];
  evidence: number;
  restatements: number;
}) {
  const [showRest, setShowRest] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggleThread = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const visible = days
    .map((d) => ({ ...d, entries: d.entries.filter((e) => showRest || e.type === 'thread' || !e.restatement) }))
    .filter((d) => d.entries.length > 0);

  return (
    <>
      <div className="block-head history-head">
        <h2>History</h2>
        <span>
          What each item added, oldest first. {evidence} evidence {evidence === 1 ? 'item' : 'items'}.
        </span>
        {restatements > 0 && (
          <button type="button" className="end" onClick={() => setShowRest(!showRest)}>
            {showRest
              ? 'Fold restatements'
              : `Show ${restatements} ${restatements === 1 ? 'restatement' : 'restatements'}`}
          </button>
        )}
      </div>

      {visible.map((d) => (
        <div key={d.date}>
          <div className="day">{d.label}</div>
          <div style={{ marginTop: 8 }}>
            {d.entries.map((e) =>
              e.type === 'item' ? (
                <div key={e.key} className="entry">
                  <span className="entry-time">{e.time}</span>
                  <div className="entry-body">
                    <span className={`dot${e.restatement ? ' hollow' : ''}`} />
                    <Note line={e} />
                    <div className="entry-meta">
                      <span className="src">{e.source}</span>
                      <span>{e.restatement ? `${e.kind} · restatement` : e.kind}</span>
                      {e.headline && <Headline text={e.headline} url={e.url} />}
                    </div>
                  </div>
                </div>
              ) : (
                <div key={e.key} className="entry">
                  <span className="entry-time">{e.time}</span>
                  <div className="entry-body">
                    <span className="dot" />
                    <div className="entry-note">{e.title}</div>
                    <div className="entry-meta">
                      <span className="src">{e.source}</span>
                      <span>{e.comments.length} comments on one thread</span>
                      {e.url && (
                        <a href={e.url} target="_blank" rel="noreferrer">
                          thread
                        </a>
                      )}
                      <button
                        type="button"
                        className="link accent"
                        aria-expanded={open.has(e.key)}
                        onClick={() => toggleThread(e.key)}
                      >
                        {open.has(e.key) ? 'Hide comments' : 'Show comments'}
                      </button>
                    </div>
                    {open.has(e.key) && (
                      <div className="children">
                        {e.comments.map((c) => (
                          <div key={c.key} className="child">
                            <span className="mono">{c.time}</span>
                            <span className="text">
                              {c.url ? (
                                <a href={c.url} target="_blank" rel="noreferrer">
                                  {c.note}
                                </a>
                              ) : (
                                c.note
                              )}
                              {c.unverified && <span className="pill">unverified</span>}
                            </span>
                            <span className="meta">{c.kind}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ),
            )}
          </div>
        </div>
      ))}

      {!showRest && restatements > 0 && (
        <div className="entry">
          <span />
          <div className="entry-body">
            <span className="dot hollow" />
            <div className="entry-note muted">
              {restatements} {restatements === 1 ? 'restatement' : 'restatements'}: items that repeat facts already in
              the story.{' '}
              <button type="button" className="link accent" onClick={() => setShowRest(true)} style={{ fontSize: 13 }}>
                Show
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Note({ line }: { line: HistoryLine }) {
  return (
    <div className={`entry-note${line.restatement ? ' muted' : ''}`}>
      {line.note}
      {line.unverified && <span className="pill">unverified</span>}
    </div>
  );
}

function Headline({ text, url }: { text: string; url: string | null }) {
  const quoted = `“${text}”`;
  return url ? (
    <a className="headline" href={url} target="_blank" rel="noreferrer">
      {quoted}
    </a>
  ) : (
    <span className="headline">{quoted}</span>
  );
}

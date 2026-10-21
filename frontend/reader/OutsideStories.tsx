'use client';
// At the end of a report: relevant items that never joined a story (score 7+), side by side.
// With a tag filter, untagged items can be added.
import { useState } from 'react';
import type { OutsideItem, Tag } from '../../api/contract';
import { ITEM_KIND_LABEL, sourceName } from '../lib/format';

type Item = OutsideItem & { when: string }; // `when` is formatted on the server

export function OutsideStories({ items, tag }: { items: Item[]; tag: Tag | null }) {
  const [untagged, setUntagged] = useState(false);
  const shown = tag
    ? items.filter((i) => i.tags.some((t) => t.id === tag.id) || (untagged && i.tags.length === 0))
    : items;

  return (
    <section className="outside">
      <div className="outside-head">
        <h2 className="label-caps section-title">Outside stories</h2>
        <span className="info">
          <button
            type="button"
            className="info-icon"
            aria-label="Where these come from"
            aria-describedby="outside-info"
          >
            i
          </button>
          <span role="tooltip" id="outside-info" className="info-tip">
            Posts and articles that look important but aren&apos;t part of any story. An AI model reads everything we
            collect and rates how relevant each item is; these got 7 or more out of 10. They stand alone because nothing
            else has reported the same thing yet, or because they don&apos;t fall under any of the subjects we follow.
            Each one shows the original post or article and why it was flagged.
          </span>
        </span>
      </div>
      <div className="notables">
        {shown.map((i) => (
          <div key={i.id} className="notable">
            <div className="notable-meta">
              <span className="score">{i.score}</span>
              <span className="src">{sourceName(i.source)}</span>
              <span>{ITEM_KIND_LABEL[i.kind]}</span>
              <span className="end">{i.when}</span>
            </div>
            {i.url ? (
              <a href={i.url} target="_blank" rel="noreferrer" className="notable-text">
                {i.text}
              </a>
            ) : (
              <span className="notable-text">{i.text}</span>
            )}
            <div className="notable-reason">{i.reason}</div>
            <div className="notable-tags" style={{ fontStyle: i.tags.length ? 'normal' : 'italic' }}>
              {i.tags.length ? i.tags.map((t) => t.label).join(' · ') : 'No tags'}
            </div>
          </div>
        ))}
      </div>
      {tag && shown.length === 0 && (
        <div className="outside-empty">
          No notable items tagged {tag.label}. Items without tags never match a tag filter.
        </div>
      )}
      {tag && items.some((i) => i.tags.length === 0) && (
        <div className="outside-row">
          <button type="button" className="link accent" onClick={() => setUntagged(!untagged)}>
            {untagged ? 'Hide untagged items' : 'Also show untagged items (score 7+)'}
          </button>
        </div>
      )}
    </section>
  );
}

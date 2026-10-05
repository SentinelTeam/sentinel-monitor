'use client';
// Sidebar: relevant items that never joined a story (score 7+). With a tag filter, untagged items can be added.
import { useState } from 'react';
import type { OutsideItem, Tag } from '../../api/contract';
import { ITEM_KIND_LABEL, sourceName } from '../lib/format';

type Item = OutsideItem & { when: string }; // `when` is formatted on the server

export function OutsideStories({ items, total, tag }: { items: Item[]; total: number; tag: Tag | null }) {
  const [untagged, setUntagged] = useState(false);
  const shown = tag ? items.filter((i) => i.tags.some((t) => t.id === tag.id) || (untagged && i.tags.length === 0)) : items;

  return (
    <aside className="aside">
      <div className="aside-head">
        <h2 className="label-caps">Outside stories</h2>
        <span>{items.length} of {total.toLocaleString('en-US')} score 7+</span>
      </div>
      <div className="aside-note">Relevant items that never joined a story. No title or summary, only the item and the reason it scored.</div>
      {shown.map((i) => (
        <div key={i.id} className="notable">
          <div className="notable-meta">
            <span className="score">{i.score}</span>
            <span className="src">{sourceName(i.source)}</span>
            <span>{ITEM_KIND_LABEL[i.kind]}</span>
            <span className="end">{i.when}</span>
          </div>
          {i.url ? (
            <a href={i.url} target="_blank" rel="noreferrer" className="notable-text">{i.text}</a>
          ) : (
            <span className="notable-text">{i.text}</span>
          )}
          <div className="notable-reason">{i.reason}</div>
          <div className="notable-tags" style={{ fontStyle: i.tags.length ? 'normal' : 'italic' }}>
            {i.tags.length ? i.tags.map((t) => t.label).join(' · ') : 'No tags'}
          </div>
        </div>
      ))}
      {tag && shown.length === 0 && (
        <div className="aside-empty">No notable items tagged {tag.label}. Items without tags never match a tag filter.</div>
      )}
      {tag && items.some((i) => i.tags.length === 0) && (
        <div className="aside-row">
          <button type="button" className="link accent" onClick={() => setUntagged(!untagged)}>
            {untagged ? 'Hide untagged items' : 'Also show untagged items (score 7+)'}
          </button>
        </div>
      )}
      <div className="planned" style={{ marginTop: 28 }}>
        <div className="label-caps">People, places, events</div>
        <p>Planned. Entities and dated events will be extracted from items and summarised here. Not available yet.</p>
      </div>
    </aside>
  );
}

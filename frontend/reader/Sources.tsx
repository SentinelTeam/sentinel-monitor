'use client';
// The "N sources" fold of a weekly storyline: the daily points it was built from, each with its sources linked straight to where
// they are (the article, the tweet, the Reddit post). The list is built only once the fold is opened, so a page with hundreds of
// storylines does not carry the markup of thousands of closed source lines.
import { useState } from 'react';
import type { WeeklyDigest } from '../../api/schemas';
import * as f from '../lib/format';
import { KIND_CLASS } from './kinds';
import { BetterSourceView } from './SourceView';

type Point = WeeklyDigest['points'][string];

export function Sources({ points }: { points: Point[] }) {
  const [open, setOpen] = useState(false);
  const count = points.reduce((n, p) => n + p.items.length, 0);
  return (
    <details className="dg-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{f.plural(count, 'source')}</summary>
      {open &&
        points.map((p, i) => (
          <div key={i} className="wk-point">
            <div className="wk-point-head">
              {p.headline} <span className="muted">· {f.dayMonth(p.date)}</span>
              <SourceTags sources={p.sources} />
            </div>
            {p.betterSource && <BetterSourceView source={p.betterSource} />}
            {p.items.map((it, j) => (
              <SourceLine key={j} item={it} />
            ))}
          </div>
        ))}
    </details>
  );
}

function SourceLine({ item }: { item: Point['items'][number] }) {
  return (
    <div className={`dg-source kind-${KIND_CLASS[item.kind]}`}>
      <div className="dg-source-line">
        <span className="score" title="Importance, 1 to 10">
          {item.importance}
        </span>
        <span className="src">{f.sourceName(item.source)}</span>
        <span className="kind-label">{f.ITEM_KIND_LABEL[item.kind]}</span>
        <span className="muted">{f.dayMonthTime(item.publishedAt)}</span>
        {item.discussionUrl && (
          <a className="dg-link" href={item.discussionUrl} target="_blank" rel="noopener noreferrer">
            discussion ↗
          </a>
        )}
      </div>
      <div className="dg-source-title">
        {item.url ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            {item.title} <span className="dg-arrow">↗</span>
          </a>
        ) : (
          <span>{item.title}</span>
        )}
      </div>
    </div>
  );
}

// What kinds of items stand behind a point: [news 3] [X 1] [Reddit 2] [4chan 1]. Each tag says what it is on hover.
function SourceTags({
  sources,
}: {
  sources: { news: number; tweets: number; reddit: number; chan: number; forums?: number };
}) {
  const tags = [
    { n: sources.news, label: 'news', title: 'news articles', kind: 'news' },
    { n: sources.tweets, label: 'X', title: 'tweets', kind: 'tweet' },
    { n: sources.reddit, label: 'Reddit', title: 'Reddit posts and comments', kind: 'reddit_post' },
    { n: sources.chan, label: '4chan', title: '4chan posts', kind: 'chan' },
    { n: sources.forums ?? 0, label: 'Forums', title: 'LessWrong and EA Forum comments', kind: 'news' },
  ].filter((t) => t.n > 0);
  return (
    <span className="wk-tags">
      {tags.map((t) => (
        <span key={t.label} className={`wk-tag kind-${t.kind}`} title={`${t.n} ${t.title}`}>
          {t.label} <b>{t.n}</b>
        </span>
      ))}
    </span>
  );
}

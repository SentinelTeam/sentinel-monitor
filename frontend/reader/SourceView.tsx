// One source of a point, as the digest shows it: its importance, where it is from, its title as a link, and why it is there. Shown by
// the page (under a point) and by the view of one source (SourceSwitch.tsx), so it has no state and runs in both places.
import type { Digest } from '../../api/schemas';
import * as f from '../lib/format';
import { KIND_CLASS } from './kinds';

// What a row shows: an item of the daily report or a kept one it left out (both say why they are there), or an item of the weekly,
// which knows only the title and the link.
type DailyItem = Digest['report']['items'][string];
export type SourceItem = Pick<DailyItem, 'kind' | 'source' | 'title' | 'url' | 'publishedAt' | 'importance'> &
  Partial<Pick<DailyItem, 'discussionUrl' | 'summary' | 'reason' | 'scopes'>>;

// `full`: the row stands alone (the view of one source), with no point's text above it to say what it is about. It then shows the
// model's summary and the item's scopes as tags (their names in `full.labels`), and the fold keeps only why it got its importance.
export function SourceView({ item, full }: { item: SourceItem; full?: { labels: Record<string, string> } }) {
  const name = f.sourceName(item.source);
  const title = item.title || (item.summary ?? '').slice(0, 100);
  return (
    <div className={`dg-source kind-${KIND_CLASS[item.kind]}`}>
      <div className="dg-source-line">
        <span className="score" title="Importance, 1 to 10">
          {item.importance}
        </span>
        <span className="src">{name}</span>
        <span className="muted">
          {f.ITEM_KIND_LABEL[item.kind]} · {f.dayMonthTime(item.publishedAt)}
        </span>
        {item.discussionUrl && (
          <a className="dg-link" href={item.discussionUrl} target="_blank" rel="noopener noreferrer">
            discussion ↗
          </a>
        )}
      </div>
      <div className="dg-source-title">
        {item.url ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            {title} <span className="dg-arrow">↗</span>
          </a>
        ) : (
          <span>{title}</span>
        )}
      </div>
      {full ? (
        <>
          {item.summary && <p className="dg-source-summary">{item.summary}</p>}
          {item.scopes && item.scopes.length > 0 && (
            <div className="dg-tags">
              {item.scopes.map((s) => (
                <span key={s} className="wk-tag">
                  {full.labels[s] ?? s.replace(/^country:/, '')}
                </span>
              ))}
            </div>
          )}
          {item.reason && (
            <details className="dg-why">
              <summary>Why this importance</summary>
              <p className="muted">{item.reason}</p>
            </details>
          )}
        </>
      ) : (
        item.summary && (
          <details className="dg-why">
            <summary>Why it’s here</summary>
            <p>{item.summary}</p>
            {item.reason && <p className="muted">{item.reason}</p>}
            {item.scopes && item.scopes.length > 0 && <p className="muted">Desks: {item.scopes.join(', ')}</p>}
          </details>
        )
      )}
    </div>
  );
}

// ⓘ with a tooltip on hover or keyboard focus (styles in globals.css).
export function Info({ children }: { children: React.ReactNode }) {
  return (
    <span className="info">
      <button type="button" className="info-icon" aria-label="About this">
        i
      </button>
      <span className="info-tip" role="tooltip">
        {children}
      </span>
    </span>
  );
}

// The main source of a point: the article from a good outlet that the daily report found by a web search. Shown before the point's own
// sources, with where it comes from said, because nothing collected it and no stage judged it.
export function BetterSourceView({ source }: { source: { title: string; url: string; site: string } }) {
  return (
    <div className="dg-source kind-news">
      <div className="dg-source-line">
        <span className="src">{source.site}</span>
        <span
          className="muted"
          title="Not one of the collected sources: a web search found it and a model picked it. Check it."
        >
          found by search
        </span>
      </div>
      <div className="dg-source-title">
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          {source.title} <span className="dg-arrow">↗</span>
        </a>
      </div>
    </div>
  );
}

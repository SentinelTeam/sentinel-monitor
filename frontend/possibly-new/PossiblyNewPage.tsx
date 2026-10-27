// Possibly new: the items the analysis kept that nothing we stored earlier looks like, each beside its closest earlier item so a reader can
// judge it (docs/designs/new-kind.md). Open to anyone, like the Digest and the Map. Whether a flag was useful is not asked yet.
import Link from 'next/link';
import { connection } from 'next/server';
import { getPossiblyNew } from '../lib/api';
import * as f from '../lib/format';
import { reportLinks } from '../lib/urls';
import { KIND_LABEL, KIND_OPTIONS, excerpt } from '../browse/browse';
import { currentUser } from '../lib/session';
import { atLeast } from '../lib/roles';
import { Header } from '../reader/Header';
import { KIND_CLASS } from '../reader/kinds';
import { alike, PERIODS, viewHref, type View } from './params';

export async function PossiblyNewPage({ view }: { view: View }) {
  await connection();
  const found = await getPossiblyNew({ days: view.days, kind: view.kind, source: view.source });
  const pct = Math.round(found.share * 100);
  const me = await currentUser();
  return (
    <>
      <Header place={{ section: 'possibly-new' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Possibly new</h1>
          <span className="info">
            <button type="button" className="info-icon" aria-label="About this page">
              i
            </button>
            <span className="info-tip" role="tooltip">
              Items we kept that nothing we stored earlier looks like: possibly the first report of something new. Each
              one is shown with the closest earlier item, so you can judge for yourself. Only English items rated{' '}
              {found.minImportance} or more are looked at, and only the {pct}% most unusual of the last{' '}
              {found.baselineDays} days are shown. It can be wrong: an unusual name or wording can make an old kind of
              story look new, and a story that first appeared in another language looks new here.
            </span>
          </span>
          <div className="segmented" role="group" aria-label="Period">
            {PERIODS.map((d) => (
              <Link key={d} href={viewHref({ ...view, days: d })} aria-current={d === view.days}>
                {d === 1 ? 'Today' : `${d} days`}
              </Link>
            ))}
          </div>
        </div>
      </div>
      <div className="page st-main">
        <form method="get" action="/possibly-new" className="st-filters">
          <input type="hidden" name="days" value={view.days} />
          <select name="kind" defaultValue={view.kind} aria-label="Kind">
            {KIND_OPTIONS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          <input
            name="source"
            defaultValue={view.source}
            placeholder="Source: feed, subreddit, account, board"
            aria-label="Source"
            className="br-source"
          />
          <button type="submit" className="st-btn">
            Filter
          </button>
          {me && atLeast(me.role, 'analyst') && (
            <Link href="/possibly-new/chan" className="muted">
              4chan, unrated →
            </Link>
          )}
          <span className="mono muted st-count">{f.plural(found.items.length, 'item')}</span>
        </form>

        {found.items.length === 0 && (
          <div className="empty">Nothing was flagged in this period. The list fills as items are kept and scored.</div>
        )}
        {found.items.map((i) => (
          <article key={i.id} className={`br-item kind-${KIND_CLASS[i.kind]}`}>
            <div className="br-head">
              <span className="br-kind">{KIND_LABEL[i.kind]}</span>
              <span className="br-source">{f.sourceName(i.source)}</span>
              <span className="mono muted">rated {i.importance}</span>
              <span className="mono muted br-time">{f.dayMonthTime(i.publishedAt)} UTC</span>
              {i.url && (
                <a href={i.url} target="_blank" rel="noreferrer" className="muted br-open">
                  open ↗
                </a>
              )}
            </div>
            {i.title && <p className="br-title">{i.title}</p>}
            <p className="br-body">{i.summary}</p>
            {i.nearest ? (
              <p className="pn-earlier muted">
                Closest earlier ({alike(i.similarity)}):{' '}
                {i.nearest.url ? (
                  <a href={i.nearest.url} target="_blank" rel="noreferrer">
                    {i.nearest.title ?? excerpt(i.nearest.summary, 140)}
                  </a>
                ) : (
                  (i.nearest.title ?? excerpt(i.nearest.summary, 140))
                )}{' '}
                · {f.sourceName(i.nearest.source)} · {f.dayMonth(i.nearest.publishedAt)}
              </p>
            ) : (
              <p className="pn-earlier muted">The earlier item it was compared with is gone.</p>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

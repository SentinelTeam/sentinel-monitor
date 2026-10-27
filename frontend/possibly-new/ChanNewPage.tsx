// Possibly new on 4chan: the first posts of threads that nothing earlier resembles. No model has read them: they are shown as written, with the
// closest earlier thing beside each one. Analysts and above (the text is 4chan's own); docs/designs/chan-new.md.
import Link from 'next/link';
import { connection } from 'next/server';
import { getChanNew } from '../lib/api';
import * as f from '../lib/format';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { excerpt } from '../browse/browse';
import { Header } from '../reader/Header';
import { chanHref, type ChanView } from './chanParams';
import { alike, PERIODS } from './params';

export async function ChanNewPage({ view }: { view: ChanView }) {
  await connection();
  await requireRole('analyst');
  const found = await getChanNew({ days: view.days, board: view.board });
  const pct = Math.round(found.share * 100);
  return (
    <>
      <Header place={{ section: 'possibly-new' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Possibly new on 4chan</h1>
          <span className="info">
            <button type="button" className="info-icon" aria-label="About this page">
              i
            </button>
            <span className="info-tip" role="tooltip">
              First posts of 4chan threads that nothing we stored earlier looks like: not a kept item, not an earlier
              thread of the last 14 days. No model has read or rated them, so many are only unusual wording, and some
              are offensive. Only the {pct}% most unusual of the last {found.baselineDays} days are shown.
            </span>
          </span>
          <div className="segmented" role="group" aria-label="Period">
            {PERIODS.map((d) => (
              <Link key={d} href={chanHref({ ...view, days: d })} aria-current={d === view.days}>
                {d === 1 ? 'Today' : `${d} days`}
              </Link>
            ))}
          </div>
        </div>
      </div>
      <div className="page st-main">
        <form method="get" action="/possibly-new/chan" className="st-filters">
          <input type="hidden" name="days" value={view.days} />
          <input name="board" defaultValue={view.board} placeholder="Board: g, biz, int…" aria-label="Board" />
          <button type="submit" className="st-btn">
            Filter
          </button>
          <Link href="/possibly-new" className="muted">
            ← Possibly new (kept items)
          </Link>
          <span className="mono muted st-count">{f.plural(found.items.length, 'thread')}</span>
        </form>

        {found.items.length === 0 && (
          <div className="empty">Nothing was flagged in this period. The list fills as threads are scored.</div>
        )}
        {found.items.map((i) => (
          <article key={i.id} className="br-item kind-chan">
            <div className="br-head">
              <span className="br-kind">4chan</span>
              <span className="br-source">/{i.board}/</span>
              <span className="mono muted br-time">{f.dayMonthTime(i.publishedAt)} UTC</span>
              {i.url && (
                <a href={i.url} target="_blank" rel="noreferrer" className="muted br-open">
                  open ↗
                </a>
              )}
            </div>
            {i.subject && <p className="br-title">{i.subject}</p>}
            <p className="br-body">{excerpt(i.text, 500)}</p>
            {i.nearest ? (
              <p className="pn-earlier muted">
                Closest earlier ({alike(i.similarity)}):{' '}
                {i.nearest.url ? (
                  <a href={i.nearest.url} target="_blank" rel="noreferrer">
                    {i.nearest.title ?? excerpt(i.nearest.text, 140)}
                  </a>
                ) : (
                  (i.nearest.title ?? excerpt(i.nearest.text, 140))
                )}{' '}
                · {f.sourceName(i.nearest.source)} · {f.dayMonth(i.nearest.publishedAt)}
              </p>
            ) : (
              <p className="pn-earlier muted">Nothing earlier to compare with, or it has since been deleted.</p>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

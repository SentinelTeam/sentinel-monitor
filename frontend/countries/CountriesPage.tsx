// Countries: what people in each country are talking about that the daily report does not have yet, one day at a time (docs/designs/early-signals.md).
// Every lead is written by a model from a sample of that day's Reddit comments of the country: what commenters say, not what is true.
// Analysts and above. A country with no lead that day is not shown.
import Link from 'next/link';
import { connection } from 'next/server';
import { getCountryLeads } from '../lib/api';
import * as f from '../lib/format';
import { requireRole } from '../lib/session';
import { Header } from '../reader/Header';
import { SignalsTabs } from '../signals/SignalsTabs';
import { DAYS_SHOWN, viewHref, type View } from './params';

export async function CountriesPage({ view }: { view: View }) {
  await connection();
  await requireRole('analyst');
  const found = await getCountryLeads(view.date);
  const total = found.countries.reduce((n, c) => n + c.leads.length, 0);
  return (
    <>
      <Header place={{ section: 'signals' }} />
      <div className="head">
        <div className="head-title">
          <h1>Signals</h1>
          {found.date && <span className="period">{f.weekdayDayMonth(found.date)}</span>}
          {found.dates.length > 0 && (
            <div className="segmented days cl-days" role="group" aria-label="Day">
              {found.dates.slice(-DAYS_SHOWN).map((d) => (
                <Link key={d} href={viewHref({ date: d })} aria-current={d === found.date}>
                  {f.dayMonth(d)}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="page wk-main">
        <SignalsTabs current="countries">
          <span className="info">
            <button type="button" className="info-icon" aria-label="About Countries">
              i
            </button>
            <span className="info-tip" role="tooltip">
              What people in each country are talking about that the daily report does not have yet. A model reads a
              sample of the day&apos;s comments from that country&apos;s community (Reddit) and writes a short lead for
              what looks new. Every lead is what commenters say, not what is true: nobody has checked it. The number is
              how important the lead looks, 1 to 10. A lead that adds to something already in the report links to it.
              Most days a country has none.
            </span>
          </span>
        </SignalsTabs>
        {found.countries.length === 0 ? (
          <div className="empty">No leads for this day. They appear once the daily run has been made.</div>
        ) : (
          <section className="dg-top">
            <div className="block-head summary-head">
              <h2>Leads by country</h2>
              <span>
                {f.plural(total, 'lead')} in {f.plural(found.countries.length, 'country', 'countries')}
              </span>
            </div>
            <div className="cl-grid">
              {found.countries.map((c) => (
                <article key={c.code} className="wk-card">
                  <h3 className="story-title">
                    {c.name}
                    <span className="mono muted cl-count">{f.plural(c.leads.length, 'lead')}</span>
                  </h3>
                  {c.leads.map((l) => (
                    <div key={l.id} className="cl-lead">
                      <h4 className="story-title">
                        <span className="score" title="How important the lead looks, 1 to 10">
                          {l.importance}
                        </span>{' '}
                        {l.headline}
                      </h4>
                      <div className="dg-source-line">
                        <span>{l.coverage === 'new' ? 'new to the report' : 'adds to the report'}</span>
                        <span>{l.confidence} confidence</span>
                        <span>{f.plural(l.evidence.length, 'comment')}</span>
                      </div>
                      <p className="story-summary">{l.summary}</p>
                      <p className="cl-why muted">{l.whyItMatters}</p>
                      {l.related.map((r) => (
                        <p key={r.id} className="cl-why muted">
                          In the report:{' '}
                          {r.url ? (
                            <a href={r.url} target="_blank" rel="noreferrer">
                              {r.title ?? r.summary.slice(0, 140)}
                            </a>
                          ) : (
                            (r.title ?? r.summary.slice(0, 140))
                          )}
                        </p>
                      ))}
                      {l.evidence.length > 0 && (
                        <details className="dg-more">
                          <summary>{f.plural(l.evidence.length, 'comment')} behind it</summary>
                          <div className="dg-sources">
                            {l.evidence.map((e) => (
                              <div key={e.id} className="dg-source kind-reddit_comment">
                                <div className="dg-source-line">
                                  <span className="src">{e.source}</span>
                                  {e.url && (
                                    <a href={e.url} target="_blank" rel="noreferrer" className="dg-link">
                                      open ↗
                                    </a>
                                  )}
                                </div>
                                <div className="dg-source-title">{e.excerpt}</div>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  ))}
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

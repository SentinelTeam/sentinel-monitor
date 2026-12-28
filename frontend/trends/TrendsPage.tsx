// The trends: how many items the analysis kept about each topic, week by week, as one small bar chart per topic. Open to anyone, like the
// Digest: it is counts of what the analysis already kept. The importance counted and the scale of the charts are in the address.
import Link from 'next/link';
import { connection } from 'next/server';
import { getTrends } from '../lib/api';
import * as f from '../lib/format';
import { Header } from '../reader/Header';
import { bars, BASE, change, COMPARED, percentLabel, TOP, WIDTH } from './chart';
import { MINIMUMS, trendsHref, type View } from './params';

export async function TrendsPage({ view }: { view: View }) {
  await connection();
  const trends = await getTrends();
  const { weeks } = trends;
  const row = Math.max(0, trends.thresholds.indexOf(view.min));
  const topics = trends.topics.map((t) => ({ ...t, counts: t.counts[row] ?? [] }));
  const busiest = Math.max(1, ...topics.flatMap((t) => t.counts));
  const middle = weeks[Math.floor((weeks.length - 1) / 2)];
  return (
    <>
      <Header place={{ section: 'trends' }} />
      <div className="head">
        <div className="head-title">
          <h1>Trends</h1>
          <span className="info">
            <button type="button" className="info-icon" aria-label="About this page">
              i
            </button>
            <span className="info-tip" role="tooltip">
              How many items the analysis kept about each topic, week by week. A week is Monday to Sunday (UTC), by the
              date the item was published. An item about two topics counts in both. A count shows how much we collected
              and kept, which is not the same as how much happened: a topic can rise because the world got worse or
              because we added a source that covers it. The weeks before 26 October 2026 are left out: the pipeline was
              starting up and its numbers cannot be compared.
            </span>
          </span>
        </div>
        <p className="tr-lede">
          Items rated <strong>{view.min} or more</strong> out of 10 each week, by topic.
        </p>
        <div className="tr-controls">
          <span className="tr-control">
            <span className="muted">Importance</span>
            <span className="segmented alone" role="group" aria-label="Importance">
              {MINIMUMS.map((m) => (
                <Link key={m} href={trendsHref({ ...view, min: m })} aria-current={m === view.min} scroll={false}>
                  {m}+
                </Link>
              ))}
            </span>
          </span>
          <span className="tr-control">
            <span className="muted">Height of the bars</span>
            <span className="segmented alone" role="group" aria-label="Height of the bars">
              <Link href={trendsHref({ ...view, scale: 'own' })} aria-current={view.scale === 'own'} scroll={false}>
                Each topic on its own scale
              </Link>
              <Link href={trendsHref({ ...view, scale: 'same' })} aria-current={view.scale === 'same'} scroll={false}>
                Same scale for all
              </Link>
            </span>
          </span>
        </div>
      </div>
      {weeks.length === 0 ? (
        <p className="muted tr-empty">No week to show yet.</p>
      ) : (
        <>
          <div className="tr-grid">
            {topics.map((t) => {
              const last = t.counts.at(-1) ?? 0;
              const diff = change(t.counts);
              const max = view.scale === 'same' ? busiest : Math.max(1, ...t.counts);
              return (
                <section key={t.key} className="tr-card">
                  <h2>{t.name}</h2>
                  <p className="tr-last">
                    <strong>{f.num(last)}</strong> <span className="muted">last week</span>
                  </p>
                  <p className="tr-change">
                    {diff === null ? (
                      <>&nbsp;</>
                    ) : diff.percent === null ? (
                      <>nothing in the weeks before</>
                    ) : (
                      <>
                        <b>{percentLabel(diff.percent)}</b> against the {Math.min(COMPARED, weeks.length - 1)} weeks
                        before ({f.num(diff.before)} a week)
                      </>
                    )}
                  </p>
                  <svg
                    className="tr-chart"
                    viewBox={`0 0 ${WIDTH} ${BASE + 22}`}
                    role="img"
                    aria-label={`${t.name}, items per week: ${t.counts.map((n, i) => `${f.dayMonth(weeks[i]!)} ${n}`).join(', ')}`}
                  >
                    <line className="tr-top" x1={0} y1={TOP} x2={WIDTH} y2={TOP} />
                    <text className="tr-axis" x={WIDTH} y={TOP - 4} textAnchor="end">
                      {f.num(max)}
                    </text>
                    {bars(t.counts, max).map((b, i) => (
                      <rect
                        key={weeks[i]}
                        className={b.last ? 'tr-bar last' : 'tr-bar'}
                        x={b.x}
                        y={b.y}
                        width={b.width}
                        height={b.height}
                        rx={Math.min(3, b.height / 2)}
                      >
                        <title>{`Week of ${f.dayMonth(weeks[i]!)}: ${f.plural(t.counts[i]!, 'item')}`}</title>
                      </rect>
                    ))}
                    <line className="tr-base" x1={0} y1={BASE} x2={WIDTH} y2={BASE} />
                    <text className="tr-axis" x={2} y={BASE + 16}>
                      {f.dayMonth(weeks[0]!)}
                    </text>
                    {weeks.length > 4 && (
                      <text className="tr-axis" x={WIDTH / 2} y={BASE + 16} textAnchor="middle">
                        {f.dayMonth(middle!)}
                      </text>
                    )}
                    {weeks.length > 1 && (
                      <text className="tr-axis" x={WIDTH - 2} y={BASE + 16} textAnchor="end">
                        {f.dayMonth(weeks.at(-1)!)}
                      </text>
                    )}
                  </svg>
                </section>
              );
            })}
          </div>
          <p className="tr-legend muted">
            <span>
              <i className="tr-key last" aria-hidden="true" /> last week
            </span>
            <span>
              <i className="tr-key" aria-hidden="true" /> earlier weeks
            </span>
            <span>One bar is one week, from the Monday under it. Hover a bar for its number.</span>
          </p>
          <section className="tr-note">
            <h2>How to read this</h2>
            <p>
              A count shows how much we collected and kept, which is not the same as how much happened. A topic can rise
              because the world got worse or because we added a source that covers it. An item about two topics counts
              in both.
            </p>
          </section>
        </>
      )}
    </>
  );
}

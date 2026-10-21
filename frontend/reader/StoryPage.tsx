// One story: summary, tags, history of its items, and how well supported it is.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getStory } from '../lib/api';
import * as f from '../lib/format';
import { reportHref, reportLinks, reportTitle, type StoryFrom } from '../lib/urls';
import { Header } from './Header';
import { historyDays } from './history';
import { Squares } from './marks';
import { StoryHistory } from './StoryHistory';

export async function StoryPage({ id, from }: { id: number; from: StoryFrom }) {
  const story = await getStory(id);
  if (!story) notFound();

  const back = reportHref(from.period, { tag: from.tag, date: from.date });
  const backLabel = reportTitle(
    from.period,
    from.tag ? { id: from.tag, label: story.tags.find((t) => t.id === from.tag)?.label ?? from.tag } : null,
  );
  const sup = story.support;
  const maxBySource = Math.max(1, ...sup.bySource.map((s) => s.items));
  const maxPerDay = Math.max(1, ...sup.evidencePerDay.map((d) => d.count));

  return (
    <>
      <Header place={null} reportLinks={reportLinks({ date: from.date })} />
      <div className="story-page">
        <Link href={back} className="back">
          ← {backLabel}
        </Link>
        <div className="story-grid">
          <main className="story-main">
            <div className="story-meta">
              <span>
                First seen <span className="mono">{f.dayMonthTime(story.firstSeen)}</span>
              </span>
              <span>
                Last seen <span className="mono">{f.dayMonthTime(story.lastSeen)}</span>
              </span>
              <span>Active on {f.plural(sup.activeDays, 'day')}</span>
              {story.status === 'closed' && <span>Closed</span>}
            </div>
            <h1 className="story-h1">{story.title}</h1>
            <div className="story-tags">
              {story.tags.map((t) => (
                <div key={t.id} className="story-tag">
                  <span>{t.label}</span>
                  <span className="meter" aria-label={`relevance ${t.relevance} of 10`}>
                    {Array.from({ length: 10 }, (_, i) => (
                      <span key={i} className={i < t.relevance ? 'on' : undefined} />
                    ))}
                  </span>
                  <span className="mono">{t.relevance}</span>
                </div>
              ))}
              <span className="small-muted" style={{ marginTop: 0 }}>
                Tags and scores are assigned automatically and can be wrong.
              </span>
            </div>

            <div className="block-head summary-head">
              <h2>Summary</h2>
              <span>Written by an LLM from the items below. Current version only.</span>
            </div>
            {story.summary ? (
              <p className="summary-body">{story.summary}</p>
            ) : (
              <p className="summary-missing">No summary yet.</p>
            )}

            <StoryHistory days={historyDays(story.items)} evidence={sup.evidence} restatements={sup.restatements} />
          </main>

          <aside className="story-aside">
            <div className="block-head">
              <h2>Support</h2>
            </div>
            <div className="support-big">
              <Squares news={sup.newsSources} social={sup.socialSources} size={14} />
              <div className="big">
                <span className="mono">{sup.newsSources + sup.socialSources}</span> independent{' '}
                {sup.newsSources + sup.socialSources === 1 ? 'source' : 'sources'}
              </div>
              <div className="sub">
                <span className="mono">{sup.items}</span> items · <span className="mono">{sup.evidence}</span> evidence
                · <span className="mono">{sup.restatements}</span> restatements
              </div>
            </div>

            <div className="side-label">Items by source</div>
            {sup.bySource.map((s) => (
              <div key={s.source} className="by-source">
                <span className="name">
                  <Squares news={s.sourceType === 'news' ? 1 : 0} social={s.sourceType === 'social' ? 1 : 0} size={9} />
                  <span>{f.sourceName(s.source)}</span>
                  <span>{f.sourceKind(s.source)}</span>
                </span>
                <span className="mono">{s.items}</span>
                <span className="bar">
                  <span style={{ width: `${Math.round((s.items / maxBySource) * 100)}%` }} />
                </span>
              </div>
            ))}
            {sup.concentration && (
              <div className="conc-box">
                {sup.concentration.items} of {sup.concentration.totalItems} items come from one{' '}
                {
                  { Reddit: 'subreddit', X: 'account', '4chan': 'board', news: 'feed' }[
                    f.sourceKind(sup.concentration.source)
                  ]
                }
                , {f.sourceName(sup.concentration.source)}.
              </div>
            )}

            {sup.evidencePerDay.length > 0 && (
              <>
                <div className="side-label" style={{ paddingTop: 20 }}>
                  Evidence per day
                </div>
                {sup.evidencePerDay.map((d) => (
                  <div key={d.date} className="per-day">
                    <span className="mono">{f.dayMonth(d.date)}</span>
                    <span className="bar">
                      <span style={{ width: `${Math.round((d.count / maxPerDay) * 100)}%` }} />
                    </span>
                    <span className="mono n">{d.count}</span>
                  </div>
                ))}
              </>
            )}

            <div className="planned-stack">
              <div className="planned">
                <div className="label-caps">People, places, organizations</div>
                <p>Planned. Not extracted yet.</p>
              </div>
              <div className="planned">
                <div className="label-caps">Dated events</div>
                <p>Planned. Not extracted yet.</p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}

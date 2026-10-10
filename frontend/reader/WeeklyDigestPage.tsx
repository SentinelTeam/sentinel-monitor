// The weekly digest: the week in brief, the storylines not to miss, then sections by desk. It is made from the seven daily
// digests, so each storyline says which days it comes from and links to the daily points behind it.
import Link from 'next/link';
import { connection } from 'next/server';
import type { WeeklyDigest, WeeklyDigestSummary } from '../../api/contract';
import { getWeekly, getWeeklyList } from '../lib/api';
import * as f from '../lib/format';
import { reportLinks } from '../lib/urls';
import { DigestToggle } from './DigestToggle';
import { Header } from './Header';

const ROWS_SHOWN = 15; // storylines of a desk listed before "Show all" (they come highest severity first)

type Storyline = WeeklyDigest['report']['sections'][number]['storylines'][number];

export async function WeeklyDigestPage({ date }: { date?: string }) {
  await connection(); // per request: the data comes from the reading API, which does not exist while the image is built
  const [list, weekly] = await Promise.all([getWeeklyList(), getWeekly(date ?? 'latest')]);
  return (
    <>
      <Header place={{ section: 'digest' }} reportLinks={reportLinks({})} />
      {weekly ? <Body weekly={weekly} list={list} /> : <Empty date={date} list={list} />}
    </>
  );
}

function Empty({ date, list }: { date?: string; list: WeeklyDigestSummary[] }) {
  return (
    <>
      <div className="head">
        <div className="head-title"><h1>Weekly digest</h1><DigestToggle current="week" /></div>
      </div>
      <div className="page">
        <div className="empty">
          {date ? `There is no weekly digest for the week ending ${f.dayMonth(date)}.` : 'No weekly digest yet.'}{' '}
          It is made once a week, on Friday night, from the seven daily digests.
          {list.length > 0 && (
            <p>Weeks with a digest, by their last day: {list.map((d, i) => (
              <span key={d.weekEnd}>{i > 0 && ', '}<Link href={`/digest/week/${d.weekEnd}`} className="accent">{f.dayMonth(d.weekEnd)}</Link></span>
            ))}</p>
          )}
        </div>
      </div>
    </>
  );
}

function Body({ weekly, list }: { weekly: WeeklyDigest; list: WeeklyDigestSummary[] }) {
  const r = weekly.report;
  const storylines = new Map<string, { storyline: Storyline; desk: string }>();
  for (const s of r.sections) for (const l of s.storylines) storylines.set(l.id, { storyline: l, desk: s.label });
  const at = list.findIndex((d) => d.weekEnd === weekly.weekEnd);
  const newer = at > 0 ? list[at - 1] : undefined;
  const older = at >= 0 ? list[at + 1] : undefined;
  const first = r.days[0]!.date;

  return (
    <>
      <div className="head">
        <div className="head-title">
          <h1>Weekly digest</h1>
          <span className="period">{f.dayMonth(first)} → {f.dayMonth(r.weekEnd)}</span>
          <DigestToggle current="week" />
          <div className="segmented" role="group" aria-label="Other weeks">
            {older ? <Link href={`/digest/week/${older.weekEnd}`}>← {f.dayMonth(older.weekEnd)}</Link> : <span className="dg-off">←</span>}
            {newer ? <Link href={`/digest/week/${newer.weekEnd}`}>{f.dayMonth(newer.weekEnd)} →</Link> : <span className="dg-off">→</span>}
          </div>
        </div>
        <div className="dg-meta muted">
          <span className="mono">{f.plural(r.counts.days, 'day')}</span>
          <span className="mono">{f.plural(r.counts.storylines, 'storyline')}</span>
          <span>made {f.dayMonthTime(weekly.createdAt)}</span>
          <Info>
            Made once a week from the seven daily digests, not from the items. Each storyline groups the daily points about one
            development over the week. The number is its severity: the highest importance among the items behind it. Open its
            daily points to see the sources.
          </Info>
        </div>
      </div>

      <div className="page">
        <main className="dg-main wk-main">
          {r.summary && (
            <section>
              <div className="block-head summary-head"><h2>The week in brief</h2></div>
              <p className="summary-body wk-brief">{r.summary}</p>
            </section>
          )}

          {r.top.length > 0 && (
            <section className="dg-top">
              <div className="block-head summary-head"><h2>Don’t miss</h2></div>
              <div className="wk-grid wk-top-grid">
              {r.top.map((id) => {
                const hit = storylines.get(id);
                return hit && (
                  <article key={id} className="wk-card" id={`top-${id}`}>
                    <h3 className="story-title">
                      <Severity value={hit.storyline.severity} /> {hit.storyline.headline}
                    </h3>
                    <div className="dg-source-line"><span>{hit.desk}</span></div>
                    <StorylineBody storyline={hit.storyline} points={weekly.points} />
                  </article>
                );
              })}
              </div>
            </section>
          )}

          <div className="wk-grid">
          {r.sections.map((s) => (
            <section key={s.desk} className="section wk-desk">
              <div className="section-head dg-section-head">
                <h2 className="section-title label-caps">{s.label}</h2>
                <span className="section-count">{f.plural(s.storylines.length, 'storyline')}</span>
              </div>
              {s.storylines.slice(0, ROWS_SHOWN).map((l) => <Row key={l.id} storyline={l} points={weekly.points} />)}
              {s.storylines.length > ROWS_SHOWN && (
                <details className="wk-rest">
                  <summary>
                    <span className="wk-rest-show">Show all {f.num(s.storylines.length)}</span>
                    <span className="wk-rest-hide">Show fewer</span>
                  </summary>
                  {s.storylines.slice(ROWS_SHOWN).map((l) => <Row key={l.id} storyline={l} points={weekly.points} />)}
                </details>
              )}
            </section>
          ))}
          </div>
        </main>
      </div>
    </>
  );
}

// What kinds of items stand behind a point: [news 3] [X 1] [Reddit 2]. Each tag says what it is on hover.
function SourceTags({ sources }: { sources: { news: number; tweets: number; reddit: number } }) {
  const tags = [
    { n: sources.news, label: 'news', title: 'news articles' },
    { n: sources.tweets, label: 'X', title: 'tweets' },
    { n: sources.reddit, label: 'Reddit', title: 'Reddit posts and comments' },
  ].filter((t) => t.n > 0);
  return (
    <span className="wk-tags">
      {tags.map((t) => <span key={t.label} className="wk-tag" title={`${t.n} ${t.title}`}>{t.label} <b>{t.n}</b></span>)}
    </span>
  );
}

// One storyline as a line: severity, headline, days. It opens to its text and the daily points behind it.
function Row({ storyline: l, points }: { storyline: Storyline; points: WeeklyDigest['points'] }) {
  return (
    <details className="wk-row" id={l.id}>
      <summary>
        <Severity value={l.severity} />
        <span className="wk-title">{l.headline}</span>
        <span className="muted wk-days">{l.dates.length === 1 ? f.dayMonth(l.dates[0]!) : `${l.dates.length} days`}</span>
      </summary>
      <div className="wk-body"><StorylineBody storyline={l} points={points} /></div>
    </details>
  );
}

// The importance of the strongest item behind a storyline (1 to 10); nothing for a weekly made before it was computed.
function Severity({ value }: { value?: number }) {
  return value ? <span className="score" title="Severity: the highest importance among the items behind it, 1 to 10">{value}</span> : null;
}

// The text of a storyline, where its evidence comes from, and the daily points behind it.
function StorylineBody({ storyline: l, points }: { storyline: Storyline; points: WeeklyDigest['points'] }) {
  const src = l.sources;
  const mix = src && [src.news && `${f.num(src.news)} news`, src.tweets && `${f.num(src.tweets)} ${src.tweets === 1 ? 'tweet' : 'tweets'}`, src.reddit && `${f.num(src.reddit)} Reddit`].filter(Boolean).join(' · ');
  return (
    <>
      <p className="story-summary">{l.text}</p>
      <div className="dg-source-line">
        <span>{l.dates.map(f.dayMonth).join(' · ')}</span>
        {l.regions && l.regions.length > 0 && <span>{l.regions.join(', ')}</span>}
        {mix && <span title={src!.names.map(f.sourceName).join(', ')}>{mix}</span>}
      </div>
      <details className="dg-more">
        <summary>{f.plural(l.points.length, 'daily point')}</summary>
        {l.points.map((p) => {
          const info = points[`${p.digestId}/${p.pointId}`];
          return info ? (
            <div key={`${p.digestId}/${p.pointId}`} className="dg-source">
              <div className="dg-source-title">
                <Link href={`/digest/${info.date}#${p.pointId}`}>{info.headline} <span className="dg-arrow">→</span></Link>
                <span className="muted"> · {f.dayMonth(info.date)}</span>
                <SourceTags sources={info.sources} />
              </div>
            </div>
          ) : null;
        })}
      </details>
    </>
  );
}

// ⓘ with a tooltip on hover or keyboard focus (styles in globals.css).
function Info({ children }: { children: React.ReactNode }) {
  return (
    <span className="info">
      <button type="button" className="info-icon" aria-label="About this digest">i</button>
      <span className="info-tip" role="tooltip">{children}</span>
    </span>
  );
}

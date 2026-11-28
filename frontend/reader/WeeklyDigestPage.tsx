// The weekly digest: the week in brief, the storylines not to miss, then sections by desk. It is made from the seven daily
// digests, so each storyline says which days it comes from and links to the daily points behind it.
import Link from 'next/link';
import { connection } from 'next/server';
import type { WeeklyDigest, WeeklyDigestSummary } from '../../api/schemas';
import { getWeekly, getWeeklyList } from '../lib/api';
import * as f from '../lib/format';
import { DeskIndex, deskId } from './DeskIndex';
import { DigestToggle } from './DigestToggle';
import { Claims, type SourceItem } from './Claims';
import { Header } from './Header';
import { KeysInfo } from './KeysInfo';
import { markdownFileName, storylineMarkdown } from './markdown';
import { MarkdownActions } from './MarkdownActions';
import { Shortcuts } from './Shortcuts';
import { Sources } from './Sources';
import { weeklyBySource } from './bySource';
import { SourceSwitch } from './SourceSwitch';

const ROWS_SHOWN = 15; // storylines of a desk listed before "Show all" (they come highest severity first)

type Storyline = WeeklyDigest['report']['sections'][number]['storylines'][number];

// What differs between the weeklies: the general one and the ones about a topic.
const KINDS = {
  general: {
    title: 'Weekly digest',
    base: '/digest/week',
    toggle: 'week' as const,
    top: 'Top threats',
    brief: 'The week in brief',
  },
  ai: {
    title: 'AI weekly digest',
    base: '/digest/ai/week',
    toggle: 'ai' as const,
    top: 'Top developments',
    brief: 'The week in AI',
  },
};
type Kind = { title: string; base: string; toggle: 'week' | 'ai'; top: string; brief: string };

export async function WeeklyDigestPage({ date, topic }: { date?: string; topic?: 'ai' }) {
  await connection(); // per request: the data comes from the reading API, which does not exist while the image is built
  const [list, weekly] = await Promise.all([getWeeklyList(topic), getWeekly(date ?? 'latest', topic)]);
  const kind: Kind = topic ? KINDS[topic] : KINDS.general;
  return (
    <>
      <Header place={{ section: 'digest' }} />
      {weekly ? <Body weekly={weekly} list={list} kind={kind} /> : <Empty date={date} list={list} kind={kind} />}
    </>
  );
}

function Empty({ date, list, kind }: { date?: string; list: WeeklyDigestSummary[]; kind: Kind }) {
  return (
    <>
      <div className="head">
        <div className="head-title">
          <h1>{kind.title}</h1>
          <DigestToggle current={kind.toggle} />
        </div>
      </div>
      <div className="page">
        <div className="empty">
          {date
            ? `There is no ${kind.title.toLowerCase()} for the week ending ${f.dayMonth(date)}.`
            : `No ${kind.title.toLowerCase()} yet.`}{' '}
          It is made once a week, on Friday night, from the seven daily digests.
          {list.length > 0 && (
            <p>
              Weeks with a digest, by their last day:{' '}
              {list.map((d, i) => (
                <span key={d.weekEnd}>
                  {i > 0 && ', '}
                  <Link href={`${kind.base}/${d.weekEnd}`} className="accent">
                    {f.dayMonth(d.weekEnd)}
                  </Link>
                </span>
              ))}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function Body({ weekly, list, kind }: { weekly: WeeklyDigest; list: WeeklyDigestSummary[]; kind: Kind }) {
  const r = weekly.report;
  const storylines = new Map<string, { storyline: Storyline; desk: string }>();
  for (const s of r.sections) for (const l of s.storylines) storylines.set(l.id, { storyline: l, desk: s.label });
  const at = list.findIndex((d) => d.weekEnd === weekly.weekEnd);
  const newer = at > 0 ? list[at - 1] : undefined;
  const older = at >= 0 ? list[at + 1] : undefined;
  const first = r.days[0]!.date;
  const scope = `${kind.base}/${weekly.weekEnd}`; // tells a storyline of this weekly from one of another week or of the AI weekly
  // Every source the weekly knows, by key, for the citations.
  const items = new Map<string, SourceItem>();
  for (const p of Object.values(weekly.points)) for (const it of p.items) items.set(it.key, it);
  // Desks come in two kinds: the general topics (and "Other"), then the countries, which only get a desk when an item has no topic.
  const countries = r.sections.filter((s) => s.desk.startsWith('country:'));
  const topics = r.sections.filter((s) => !s.desk.startsWith('country:'));
  // The week read by source: every source's list goes to the browser with the page, so choosing one is immediate.
  const bySource = weeklyBySource({ sections: r.sections, points: weekly.points });

  return (
    <>
      <div className="head">
        <div className="head-title">
          <h1>{kind.title}</h1>
          <span className="period">
            {f.dayMonth(first)} → {f.dayMonth(r.weekEnd)}
          </span>
          <DigestToggle current={kind.toggle} />
          <div className="segmented" role="group" aria-label="Other weeks">
            {older ? (
              <Link href={`${kind.base}/${older.weekEnd}`}>← {f.dayMonth(older.weekEnd)}</Link>
            ) : (
              <span className="dg-off">←</span>
            )}
            {newer ? (
              <Link href={`${kind.base}/${newer.weekEnd}`}>{f.dayMonth(newer.weekEnd)} →</Link>
            ) : (
              <span className="dg-off">→</span>
            )}
          </div>
        </div>
        <div className="dg-meta muted">
          <span className="mono">{f.plural(r.counts.days, 'day')}</span>
          <span className="mono">{f.plural(r.counts.storylines, 'storyline')}</span>
          <span>made {f.dayMonthTime(weekly.createdAt)}</span>
          <Info>
            Made once a week from the seven daily digests, not from the items. Each storyline groups the daily points
            about one development over the week. The number is its severity: the highest importance among the items
            behind it. Open its daily points to see the sources.
          </Info>
          <KeysInfo />
        </div>
      </div>

      <div className="page">
        <Shortcuts />
        <main className="dg-main wk-main">
          <SourceSwitch
            groups={bySource.groups}
            desks={(r.topic ? r.sections : [...topics, ...countries]).map((s) => s.label)}
            lists={Object.fromEntries(Object.entries(bySource.lists).map(([key, items]) => [key, { items }]))}
            index={
              <DeskIndex
                unit="storyline"
                groups={(r.topic
                  ? [{ title: 'By subcategory', list: r.sections }]
                  : [
                      { title: 'Topics', list: topics },
                      { title: 'Countries', list: countries },
                    ]
                ).map((g) => ({
                  title: g.title,
                  desks: g.list.map((s) => ({ desk: s.desk, label: s.label, count: s.storylines.length })),
                }))}
              />
            }
          >
            {r.summary && (
              <section>
                <div className="block-head summary-head">
                  <h2>{kind.brief}</h2>
                </div>
                <p className="summary-body wk-brief">
                  {r.summaryClaims ? <Claims claims={r.summaryClaims} items={items} /> : r.summary}
                </p>
              </section>
            )}

            {r.top.length > 0 && (
              <section className="dg-top" data-nav-section>
                <div className="block-head summary-head">
                  <h2>{kind.top}</h2>
                </div>
                <div className="wk-grid wk-top-grid">
                  {r.top.map((id) => {
                    const hit = storylines.get(id);
                    return (
                      hit && (
                        <article key={id} className="wk-card" data-nav id={`top-${id}`}>
                          <h3 className="story-title">
                            <Severity value={hit.storyline.severity} /> {hit.storyline.headline}
                          </h3>
                          <div className="dg-source-line">
                            <span>{hit.desk}</span>
                          </div>
                          <StorylineBody
                            storyline={hit.storyline}
                            points={weekly.points}
                            items={items}
                            desk={hit.desk}
                            scope={scope}
                          />
                        </article>
                      )
                    );
                  })}
                </div>
              </section>
            )}

            {r.themes && r.themes.length > 0 && (
              <section className="dg-top">
                <div className="block-head summary-head">
                  <h2>Key themes</h2>
                </div>
                <ul className="wk-themes">
                  {r.themes.map((t, i) => (
                    <li key={i}>
                      <Claims claims={[t]} items={items} />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {[
              ...(r.topic
                ? [{ title: 'By subcategory', list: r.sections }]
                : [
                    { title: 'General topics', list: topics },
                    { title: 'Countries', list: countries },
                  ]),
            ]
              .filter((g) => g.list.length > 0)
              .map(({ title, list }) => (
                <div key={title} className="wk-group">
                  <div className="wk-divider">
                    <span>{title}</span>
                  </div>
                  <div className="wk-grid">
                    {list.map((s) => (
                      <section key={s.desk} id={deskId(s.desk)} className="section wk-desk" data-nav-section>
                        <div className="section-head dg-section-head">
                          <h2 className="section-title label-caps">{s.label}</h2>
                          <span className="section-count">{f.plural(s.storylines.length, 'storyline')}</span>
                        </div>
                        {s.storylines.slice(0, ROWS_SHOWN).map((l) => (
                          <Row
                            key={l.id}
                            storyline={l}
                            points={weekly.points}
                            items={items}
                            desk={s.label}
                            scope={scope}
                          />
                        ))}
                        {s.storylines.length > ROWS_SHOWN && (
                          <details className="wk-rest">
                            <summary>
                              <span className="wk-rest-show">Show all {f.num(s.storylines.length)}</span>
                              <span className="wk-rest-hide">Show fewer</span>
                            </summary>
                            {s.storylines.slice(ROWS_SHOWN).map((l) => (
                              <Row
                                key={l.id}
                                storyline={l}
                                points={weekly.points}
                                items={items}
                                desk={s.label}
                                scope={scope}
                              />
                            ))}
                          </details>
                        )}
                      </section>
                    ))}
                  </div>
                </div>
              ))}

            {r.bottomLine && r.bottomLine.length > 0 && (
              <section>
                <div className="block-head summary-head">
                  <h2>Bottom line</h2>
                </div>
                <p className="summary-body wk-brief">
                  <Claims claims={r.bottomLine} items={items} />
                </p>
              </section>
            )}
          </SourceSwitch>
        </main>
      </div>
    </>
  );
}

// One storyline as a line: severity, headline, days. It opens to its text and the sources behind it.
function Row({
  storyline: l,
  points,
  items,
  desk,
  scope,
}: {
  storyline: Storyline;
  points: WeeklyDigest['points'];
  items: Map<string, SourceItem>;
  desk: string;
  scope: string;
}) {
  return (
    <details className="wk-row" data-nav id={l.id}>
      <summary>
        <Severity value={l.severity} />
        <span className="wk-title">{l.headline}</span>
        <span className="muted wk-days">
          {l.dates.length === 1 ? f.dayMonth(l.dates[0]!) : `${l.dates.length} days`}
        </span>
      </summary>
      <div className="wk-body">
        <StorylineBody storyline={l} points={points} items={items} desk={desk} scope={scope} />
      </div>
    </details>
  );
}

// The importance of the strongest item behind a storyline (1 to 10); nothing for a weekly made before it was computed.
function Severity({ value }: { value?: number }) {
  return value ? (
    <span className="score" title="Severity: the highest importance among the items behind it, 1 to 10">
      {value}
    </span>
  ) : null;
}

// The text of a storyline, where its evidence comes from, and the daily points behind it.
function StorylineBody({
  storyline: l,
  points,
  items,
  desk,
  scope,
}: {
  storyline: Storyline;
  points: WeeklyDigest['points'];
  items: Map<string, SourceItem>;
  desk: string;
  scope: string;
}) {
  const src = l.sources;
  const behind = l.points.flatMap((p) => {
    const info = points[`${p.digestId}/${p.pointId}`];
    return info ? [info] : [];
  });
  const mix =
    src &&
    [
      src.news && `${f.num(src.news)} news`,
      src.tweets && `${f.num(src.tweets)} ${src.tweets === 1 ? 'tweet' : 'tweets'}`,
      src.reddit && `${f.num(src.reddit)} Reddit`,
      src.chan && `${f.num(src.chan)} 4chan`,
      src.forums && `${f.num(src.forums)} ${src.forums === 1 ? 'forum comment' : 'forum comments'}`,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      <p className="story-summary">{l.claims ? <Claims claims={l.claims} items={items} /> : l.text}</p>
      <div className="dg-source-line">
        <span>{l.dates.map(f.dayMonth).join(' · ')}</span>
        {l.regions && l.regions.length > 0 && <span>{l.regions.join(', ')}</span>}
        {mix && <span title={src!.names.map(f.sourceName).join(', ')}>{mix}</span>}
      </div>
      <Sources points={behind} />
      <MarkdownActions
        id={`${scope}:${l.id}`}
        headline={l.headline}
        desk={desk}
        texts={{
          plain: storylineMarkdown(l, points, desk, 'plain'),
          markdown: storylineMarkdown(l, points, desk, 'markdown'),
        }}
        fileName={markdownFileName(l.headline)}
      />
    </>
  );
}

// ⓘ with a tooltip on hover or keyboard focus (styles in globals.css).
function Info({ children }: { children: React.ReactNode }) {
  return (
    <span className="info">
      <button type="button" className="info-icon" aria-label="About this digest">
        i
      </button>
      <span className="info-tip" role="tooltip">
        {children}
      </span>
    </span>
  );
}

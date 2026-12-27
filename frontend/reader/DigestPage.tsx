// The digest: the daily report of items. A summary of the day, the points to not miss, then sections by desk; each point
// groups the items about one development and links to every source, so a reader can go and check.
import Link from 'next/link';
import { connection } from 'next/server';
import type { Digest, DigestSummary, KeptItem } from '../../api/schemas';
import { getDigest, getDigestKept, getDigestList } from '../lib/api';
import * as f from '../lib/format';
import { fileInBoth, type Shown } from './alsoFiled';
import { itemsOfSource, leftOut, leftOutOfSource, reportItems, sourceGroups } from './bySource';
import { byPlace, NICHE, nicheFamilies } from './niche';
import { BetterSourceView, Info, SourceView, type SourceItem } from './SourceView';
import { SourceSwitch } from './SourceSwitch';
import { DeskIndex, deskId } from './DeskIndex';
import { DigestToggle } from './DigestToggle';
import { Header } from './Header';
import { KeysInfo } from './KeysInfo';
import { markdownFileName, pointMarkdown } from './markdown';
import { MarkdownActions } from './MarkdownActions';
import { itemIds, reportOf } from './marked';
import { ReportReading } from './ReportReading';
import { SignedIn } from './SignedIn';
import { SignInToExport } from './SignInToExport';
import { Shortcuts } from './Shortcuts';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];

const SOURCES_SHOWN = 3; // sources listed under a point before "N more sources"

// `?source=` shows only the items of one source instead of the points: SourceSwitch reads it in the browser, so choosing a source
// does not ask the server again.
export async function DigestPage({ date }: { date?: string }) {
  // Render per request, never at build time: the data comes from the reading API, which does not exist while the image is built.
  // (The Daily and Weekly pages get this for free by reading searchParams.)
  await connection();
  const [list, digest, kept] = await Promise.all([
    getDigestList(),
    getDigest(date ?? 'latest'),
    getDigestKept(date ?? 'latest'),
  ]);
  // "latest" is asked twice: should a report be made between the two answers, the kept items are of another day and are not shown.
  const ofDay = digest && kept?.date === digest.date ? kept : null;
  const left = digest && ofDay ? leftOut(digest.report, ofDay.items) : [];
  const labels = { ...digest?.scopeLabels, ...ofDay?.scopeLabels };

  return (
    <>
      <Header place={{ section: 'digest' }} />
      {digest ? <Body digest={digest} list={list} left={left} labels={labels} /> : <Empty date={date} list={list} />}
    </>
  );
}

function Empty({ date, list }: { date?: string; list: DigestSummary[] }) {
  return (
    <>
      <div className="head">
        <div className="head-title">
          <h1>Digest</h1>
        </div>
      </div>
      <div className="page">
        <div className="empty">
          {date ? `There is no digest for ${f.dayMonth(date)}.` : 'No digest yet.'} A digest is made once a day, after
          06:00 UTC, from the items that passed both checks.
          {list.length > 0 && (
            <p>
              Digests exist for:{' '}
              {list.map((d, i) => (
                <span key={d.date}>
                  {i > 0 && ', '}
                  <Link href={`/digest/${d.date}`} className="accent">
                    {f.dayMonth(d.date)}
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

function Body({
  digest,
  list,
  left,
  labels,
}: {
  digest: Digest;
  list: DigestSummary[];
  left: KeptItem[];
  labels: Record<string, string>; // the names of the items' scopes
}) {
  const r = digest.report;
  const groups = sourceGroups(r, left);
  // Every source's list goes to the browser with the page, so choosing one is immediate.
  const lists = Object.fromEntries(
    groups.map((g) => [g.key, { items: itemsOfSource(r, g.key), left: leftOutOfSource(left, g.key) }]),
  );
  const points = new Map<string, { point: Point; desk: string }>();
  for (const s of r.sections) for (const p of s.points) points.set(p.id, { point: p, desk: s.label });
  // The sections as shown: a point about a topic (AI) that was filed under another desk is also in the topic's section.
  const sections = fileInBoth(r.sections, r.items);
  // The desks of the smaller sources (niche.ts): the points that a Chinese outlet, a board or a forum stands behind, and the kept
  // items of those sources that the report left out, which do not compete for its places.
  const niche = nicheFamilies(
    [
      ...reportItems(r).map((x) => ({ id: x.id, item: x.item as SourceItem, point: x.point.id as string | undefined })),
      ...left.map((x) => ({ id: x.id, item: x as SourceItem, point: undefined })),
    ],
    (row) => row.item,
    NICHE.daily,
  ).map((fam) => ({
    ...fam,
    desk: `sources ${fam.key}`,
    points: byPlace(fam.rows, (row) => row.point).flatMap((p) => {
      const hit = points.get(p.place);
      return hit ? [{ ...hit, first: p.rows.map((row) => row.id) }] : [];
    }),
    out: fam.rows.filter((row) => row.point === undefined),
  }));
  // Newer and older dates that have a report, for the arrows.
  const at = list.findIndex((d) => d.date === digest.date);
  const newer = at > 0 ? list[at - 1] : undefined;
  const older = at >= 0 ? list[at + 1] : undefined;

  return (
    <>
      <div className="head">
        <div className="head-title">
          <h1>Digest</h1>
          <span className="period">{f.weekdayDayMonth(digest.date)}</span>
          <DigestToggle current="day" />
          <div className="segmented" role="group" aria-label="Other days">
            {older ? (
              <Link href={`/digest/${older.date}`}>← {f.dayMonth(older.date)}</Link>
            ) : (
              <span className="dg-off">←</span>
            )}
            {newer ? (
              <Link href={`/digest/${newer.date}`}>{f.dayMonth(newer.date)} →</Link>
            ) : (
              <span className="dg-off">→</span>
            )}
          </div>
        </div>
        <div className="dg-meta muted">
          <span>
            {f.dayMonthTime(r.window.start)} → {f.dayMonthTime(r.window.end)} UTC
          </span>
          <span className="mono">{f.plural(r.counts.items, 'item')}</span>
          <span className="mono">{f.plural(r.counts.points, 'point')}</span>
          <span>made {f.dayMonthTime(digest.createdAt)}</span>
          <Info>
            Made once a day from the items that passed two checks: a quick one on the title and start of the text, then
            a closer one on the full article. Each point groups the items about one development. A point sits under one
            desk, and is shown under AI too when an item behind it is about AI (it says "also in"), so the desk counts
            add up to more than the total. Open a source to check it yourself.
          </Info>
          <KeysInfo />
        </div>
      </div>

      <div className="page">
        <Shortcuts />
        <SignedIn>
          <ReportReading />
        </SignedIn>
        <main className="dg-main wk-main">
          <SourceSwitch
            groups={groups}
            lists={lists}
            desks={sections.map((s) => s.label)}
            labels={labels}
            index={
              <DeskIndex
                groups={[
                  {
                    title: niche.length > 0 ? 'Desks' : undefined,
                    desks: sections.map((s) => ({ desk: s.desk, label: s.label, count: s.points.length })),
                  },
                  {
                    title: 'Smaller sources',
                    desks: niche.map((fam) => ({
                      desk: fam.desk,
                      label: fam.label,
                      count: fam.points.length + fam.out.length,
                    })),
                  },
                ]}
                unit="point"
              />
            }
          >
            {r.summary && (
              <section>
                <div className="block-head summary-head">
                  <h2>The day in brief</h2>
                </div>
                <p className="summary-body">{r.summary}</p>
              </section>
            )}

            {r.top.length > 0 && (
              <section className="dg-top" data-nav-section>
                <div className="block-head summary-head">
                  <h2>Don’t miss</h2>
                </div>
                <ol>
                  {r.top.map((id) => {
                    const hit = points.get(id);
                    return (
                      hit && (
                        <li key={id}>
                          <a href={`#${id}`}>{hit.point.headline}</a>
                          <span className="muted"> · {hit.desk}</span>
                        </li>
                      )
                    );
                  })}
                </ol>
              </section>
            )}

            {niche.map((fam) => (
              <section key={fam.key} id={deskId(fam.desk)} className="section" data-nav-section>
                <div className="section-head dg-section-head">
                  <h2 className="section-title label-caps">{fam.label}</h2>
                  <span className="section-count">
                    {fam.points.length > 0 ? f.plural(fam.points.length, 'point') : f.plural(fam.out.length, 'item')}
                  </span>
                  <Info>
                    A desk by source, not by topic: the points that {fam.label.toLowerCase()} stand behind, which the
                    large news feeds tend to crowd out. Each point is also under its own desk further down. A few per
                    source at most; the Sources row has everything a source had.
                  </Info>
                </div>
                {fam.points.map((p) => (
                  <PointView
                    key={p.point.id}
                    filed={{ point: p.point, home: p.desk, alsoIn: [] }}
                    items={r.items}
                    desk={fam.label}
                    date={digest.date}
                    first={p.first}
                  />
                ))}
                {fam.out.length > 0 && (
                  <div className="dg-by-source dg-niche-out">
                    {fam.out.map((x) => (
                      <div key={x.id} data-nav>
                        <SourceView item={x.item} full={{ labels }} />
                        <div className="dg-in muted">kept, not in the report</div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}

            {sections.map((s) => (
              <section key={s.desk} id={deskId(s.desk)} className="section" data-nav-section>
                <div className="section-head dg-section-head">
                  <h2 className="section-title label-caps">{s.label}</h2>
                  <span className="section-count">{f.plural(s.points.length, 'point')}</span>
                </div>
                {s.points.map((p) => (
                  <PointView
                    key={p.home ? `${p.point.id}-copy` : p.point.id}
                    filed={p}
                    items={r.items}
                    desk={s.label}
                    date={digest.date}
                  />
                ))}
              </section>
            ))}
          </SourceSwitch>
        </main>
      </div>
    </>
  );
}

function PointView({
  filed,
  items,
  desk,
  date,
  first,
}: {
  filed: Shown<Point>;
  items: Report['items'];
  desk: string;
  date: string;
  first?: string[]; // in a desk of smaller sources: the items of those sources, shown before the others
}) {
  const { point, home, alsoIn } = filed;
  const lead = (id: string) => (first?.includes(id) ? 1 : 0);
  const sources = point.items
    .map((id) => ({ id, item: items[id]! }))
    .filter((x) => x.item)
    .sort((a, b) => lead(b.id) - lead(a.id) || b.item.importance - a.item.importance);
  // In a desk of smaller sources the point shows those sources, all of them, and folds the others away.
  const cut = first ? sources.filter((x) => lead(x.id)).length : SOURCES_SHOWN;
  const shown = sources.slice(0, cut);
  const more = sources.slice(cut);
  return (
    <article
      className="dg-point"
      data-nav
      id={home ? `${point.id}-in-${deskId(desk)}` : point.id}
      data-report={reportOf(`day:${date}:${point.id}`, point.headline, home ?? desk, itemIds(point.items))}
    >
      <h3 className="story-title">
        {point.headline}
        {home && (
          <span
            className="dg-also"
            title={
              first
                ? `Filed under ${home}; shown here too because a source behind it is one of the ${desk.toLowerCase()}`
                : `Filed under ${home}; shown here too because an item behind it is about ${desk}`
            }
          >
            also in {home}
          </span>
        )}
        {alsoIn.map((d) => (
          <span key={d} className="dg-also" title={`Also shown under ${d}, because an item behind it is about ${d}`}>
            also in {d}
          </span>
        ))}
      </h3>
      <p className="story-summary">{point.text}</p>
      <SignedIn otherwise={<SignInToExport />}>
        <MarkdownActions
          id={`day:${date}:${point.id}`}
          headline={point.headline}
          desk={home ?? desk}
          texts={{
            plain: pointMarkdown(point, items, 'plain'),
            markdown: pointMarkdown(point, items, 'markdown'),
          }}
          items={itemIds(point.items)}
          fileName={markdownFileName(point.headline)}
        />
      </SignedIn>
      <div className="dg-sources">
        {point.betterSource && <BetterSourceView source={point.betterSource} />}
        {shown.map((x) => (
          <SourceView key={x.id} item={x.item} />
        ))}
        {more.length > 0 && (
          <details className="dg-more">
            <summary>
              {more.length} {first ? 'other' : 'more'} {more.length === 1 ? 'source' : 'sources'}
            </summary>
            {more.map((x) => (
              <SourceView key={x.id} item={x.item} />
            ))}
          </details>
        )}
      </div>
    </article>
  );
}

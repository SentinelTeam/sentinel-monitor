// The digest: the daily report of items. A summary of the day, the points to not miss, then sections by desk; each point
// groups the items about one development and links to every source, so a reader can go and check.
import Link from 'next/link';
import { connection } from 'next/server';
import type { Digest, DigestSummary } from '../../api/schemas';
import { getDigest, getDigestList } from '../lib/api';
import * as f from '../lib/format';
import { fileInBoth, type Shown } from './alsoFiled';
import { itemsOfSource, sourceGroups } from './bySource';
import { DeskIndex, deskId } from './DeskIndex';
import { DigestToggle } from './DigestToggle';
import { Header } from './Header';
import { KeysInfo } from './KeysInfo';
import { KIND_CLASS } from './kinds';
import { markdownFileName, pointMarkdown } from './markdown';
import { MarkdownActions } from './MarkdownActions';
import { Shortcuts } from './Shortcuts';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];
type Item = Report['items'][string];

const SOURCES_SHOWN = 3; // sources listed under a point before "N more sources"

// `source`: show only the items of that source (a key of sourceGroups), as a list, instead of the points.
export async function DigestPage({ date, source }: { date?: string; source?: string }) {
  // Render per request, never at build time: the data comes from the reading API, which does not exist while the image is built.
  // (The Daily and Weekly pages get this for free by reading searchParams.)
  await connection();
  const [list, digest] = await Promise.all([getDigestList(), getDigest(date ?? 'latest')]);

  return (
    <>
      <Header place={{ section: 'digest' }} />
      {digest ? <Body digest={digest} list={list} source={source} /> : <Empty date={date} list={list} />}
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

function Body({ digest, list, source }: { digest: Digest; list: DigestSummary[]; source?: string }) {
  const r = digest.report;
  const groups = sourceGroups(r);
  const chosen = groups.find((g) => g.key === source);
  const points = new Map<string, { point: Point; desk: string }>();
  for (const s of r.sections) for (const p of s.points) points.set(p.id, { point: p, desk: s.label });
  // The sections as shown: a point about a topic (AI) that was filed under another desk is also in the topic's section.
  const sections = fileInBoth(r.sections, r.items);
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
        <main className="dg-main wk-main">
          {!chosen && (
            <DeskIndex
              groups={[{ desks: sections.map((s) => ({ desk: s.desk, label: s.label, count: s.points.length })) }]}
              unit="point"
            />
          )}

          <nav className="desk-index" aria-label="Show one source">
            <div className="desk-index-group">
              <span className="desk-index-title">Sources</span>
              {chosen && <Link href={`/digest/${digest.date}`}>all</Link>}
              {groups.map((g) => (
                <Link
                  key={g.key}
                  href={`/digest/${digest.date}?source=${encodeURIComponent(g.key)}`}
                  aria-current={g.key === chosen?.key ? 'true' : undefined}
                  title={f.plural(g.count, 'item')}
                >
                  {g.label} <span className="mono muted">{g.count}</span>
                </Link>
              ))}
            </div>
          </nav>

          {chosen && (
            <section className="section" data-nav-section>
              <div className="section-head dg-section-head">
                <h2 className="section-title label-caps">{chosen.label}</h2>
                <span className="section-count">{f.plural(chosen.count, 'item')}</span>
              </div>
              <div className="dg-sources dg-by-source">
                {itemsOfSource(r, chosen.key).map((x) => (
                  <div key={x.id} data-nav>
                    <SourceView item={x.item} />
                    <div className="dg-in muted">
                      in <Link href={`/digest/${digest.date}#${x.point.id}`}>{x.point.headline}</Link> · {x.point.desk}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {!chosen && r.summary && (
            <section>
              <div className="block-head summary-head">
                <h2>The day in brief</h2>
              </div>
              <p className="summary-body">{r.summary}</p>
            </section>
          )}

          {!chosen && r.top.length > 0 && (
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

          {(chosen ? [] : sections).map((s) => (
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
}: {
  filed: Shown<Point>;
  items: Report['items'];
  desk: string;
  date: string;
}) {
  const { point, home, alsoIn } = filed;
  const sources = point.items
    .map((id) => ({ id, item: items[id]! }))
    .filter((x) => x.item)
    .sort((a, b) => b.item.importance - a.item.importance);
  const shown = sources.slice(0, SOURCES_SHOWN);
  const more = sources.slice(SOURCES_SHOWN);
  return (
    <article className="dg-point" data-nav id={home ? `${point.id}-in-${deskId(desk)}` : point.id}>
      <h3 className="story-title">
        {point.headline}
        {home && (
          <span
            className="dg-also"
            title={`Filed under ${home}; shown here too because an item behind it is about ${desk}`}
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
      <MarkdownActions
        id={`day:${date}:${point.id}`}
        headline={point.headline}
        desk={home ?? desk}
        texts={{
          plain: pointMarkdown(point, items, home ?? desk, 'plain'),
          markdown: pointMarkdown(point, items, home ?? desk, 'markdown'),
        }}
        fileName={markdownFileName(point.headline)}
      />
      <div className="dg-sources">
        {shown.map((x) => (
          <SourceView key={x.id} item={x.item} />
        ))}
        {more.length > 0 && (
          <details className="dg-more">
            <summary>
              {more.length} more {more.length === 1 ? 'source' : 'sources'}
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

function SourceView({ item }: { item: Item }) {
  const name = f.sourceName(item.source);
  const title = item.title || item.summary.slice(0, 100);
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
      <details className="dg-why">
        <summary>Why it’s here</summary>
        <p>{item.summary}</p>
        {item.reason && <p className="muted">{item.reason}</p>}
        {item.scopes.length > 0 && <p className="muted">Desks: {item.scopes.join(', ')}</p>}
      </details>
    </div>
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

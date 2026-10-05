// Daily and Weekly: one layout, sections by subject, as a list or a grid.
import Link from 'next/link';
import type { Period, Report, ReportStory, Section, WeakStory } from '../../api/contract';
import { getReport } from '../lib/api';
import * as f from '../lib/format';
import { currentTheme } from '../lib/theme';
import { reportHref, storyHref, type ReportState } from '../lib/urls';
import { Fold } from './Fold';
import { Header } from './Header';
import { Squares, Strip } from './marks';
import { OutsideStories } from './OutsideStories';

const PER_SECTION = 4; // stories shown before "Show N more"
const VISIBLE_CHIPS = 10; // tag chips after All and AI; the rest go behind "+ N more"
const OTHER_SUBJECTS = 16;

interface Ctx {
  period: Period;
  report: Report;
  state: ReportState;
  href: (patch: Partial<ReportState>) => string;
}

export async function ReportPage({ period, state }: { period: Period; state: ReportState }) {
  const [report, theme] = await Promise.all([getReport(period, state), currentTheme()]);
  const href = (patch: Partial<ReportState>) => reportHref(period, { ...state, ...patch });
  const ctx: Ctx = { period, report, state, href };
  const weekly = period === 'weekly';
  const end = report.window.end;

  return (
    <>
      <Header
        active={period}
        links={{ daily: reportHref('daily', state), weekly: reportHref('weekly', state) }}
        stamp={`${f.fullDate(end)} · ${f.time(end)} UTC`}
        theme={theme}
      >
        <FilterBar ctx={ctx} />
      </Header>

      <div className="head">
        <div className="head-title">
          <h1>{titleOf(period, report)}</h1>
          <span className="period">
            {weekly
              ? `7 days, ${f.weekdayDayMonth(report.days[0]!)} – ${f.weekdayDayMonth(report.days.at(-1)!)}`
              : `Last 24 hours, to ${f.weekdayDayMonth(end)} ${f.time(end)} UTC`}
          </span>
          <span className="step">
            <Link href={href({ date: f.shiftDate(report.date, weekly ? -7 : -1) })}>← Earlier</Link>
            <Link href={href({ date: f.shiftDate(report.date, weekly ? 7 : 1) })}>Later →</Link>
          </span>
        </div>
        <div className="counts">
          <span><span className="mono">{f.num(report.counts.stories)}</span> stories with 2+ sources</span>
          <span>
            <span className="mono">{f.num(report.counts.weak)}</span> single-source, {state.weak ? 'shown under each section' : 'hidden'}
          </span>
          <span>
            {report.tag ? (
              <><span className="mono">{report.outside.items.filter((i) => i.tags.some((t) => t.id === report.tag!.id)).length}</span> notable items tagged {report.tag.label}</>
            ) : (
              <><span className="mono">{f.num(report.outside.total)}</span> notable items outside stories</>
            )}
          </span>
        </div>
        <div className="key">
          <span className="key-text">
            {report.tag
              ? `Stories tagged ${report.tag.label}, ranked by their ${report.tag.label} relevance, then sources, then new evidence. Sections use each story's next-highest tag.`
              : `Ranked by highest tag relevance, then independent sources, then new evidence. Each story sits under its highest tag; rank numbers run across the whole page.${weekly ? ' Stories seen on one day only are folded.' : ''}`}
          </span>
          <span className="key-legend">
            <Squares news={2} social={1} size={8} />
            One square per independent source: filled = news feed, outline = Reddit or X account
          </span>
        </div>
      </div>

      <div className="page">
        <main style={{ minWidth: 0 }}>
          {report.sections.length === 0 && (
            <div className="empty">{report.tag ? `No stories tagged ${report.tag.label} in this period.` : 'No stories in this period.'}</div>
          )}
          {state.view === 'grid' ? (
            <div className="tiles">
              {report.sections.map((s) => <Tile key={s.key} s={s} ctx={ctx} />)}
            </div>
          ) : (
            report.sections.map((s) => <ListSection key={s.key} s={s} ctx={ctx} />)
          )}
          {!report.tag && <OtherSubjects ctx={ctx} />}
        </main>
        <OutsideStories
          items={report.outside.items.map((i) => ({ ...i, when: weekly ? f.dayMonthTime(i.publishedAt) : f.time(i.publishedAt) }))}
          total={report.outside.total}
          tag={report.tag}
        />
      </div>
    </>
  );
}

export function titleOf(period: Period, report: Pick<Report, 'tag'>): string {
  return `${period === 'daily' ? 'Daily' : 'Weekly'}${report.tag ? ` · ${report.tag.label}` : ''}`;
}

// ── filter bar ──────────────────────────────────────────────────────────

function FilterBar({ ctx }: { ctx: Ctx }) {
  const { report, state, href } = ctx;
  const others = report.tags.filter((t) => t.tag.id !== 'ai');
  const visible = others.slice(0, VISIBLE_CHIPS);
  const rest = others.slice(VISIBLE_CHIPS);
  const current = report.tag && report.tag.id !== 'ai' && !visible.some((t) => t.tag.id === report.tag!.id) ? report.tag : null;
  const chip = (label: string, tag: string | undefined, main = false) => (
    <Link key={label} href={href({ tag })} className={`chip${main ? ' chip-main' : ''}`} aria-current={state.tag === tag ? 'true' : undefined}>
      {label}
    </Link>
  );

  return (
    <div className="filters">
      <span className="filters-label">Filter by tag</span>
      {chip('All', undefined)}
      {chip('AI', 'ai', true)}
      {visible.map((t) => chip(t.tag.label, t.tag.id))}
      {current && chip(current.label, current.id)}
      {rest.length > 0 && (
        <details className="more-tags">
          <summary>+ {rest.length} more</summary>
          <div className="more-tags-list">{rest.map((t) => chip(t.tag.label, t.tag.id))}</div>
        </details>
      )}
      <div className="segmented" role="group" aria-label="Layout">
        <Link href={href({ view: 'list' })} aria-current={state.view !== 'grid' ? 'true' : undefined}>List</Link>
        <Link href={href({ view: 'grid' })} aria-current={state.view === 'grid' ? 'true' : undefined}>Grid</Link>
      </div>
      <Link href={href({ weak: !state.weak })} className="switch" role="switch" aria-checked={!!state.weak}>
        <span className="switch-track" />
        <span>Show weak</span>
        <span className="mono muted" style={{ fontSize: 12 }}>{f.num(report.counts.weak)} single-source</span>
      </Link>
    </div>
  );
}

// ── shared pieces ───────────────────────────────────────────────────────

function sectionMeta(s: Section, weekly: boolean): string {
  const base = `${f.plural(s.total, 'story', 'stories')} with 2+ sources`;
  return weekly && s.oneDayOnly > 0 ? `${base}, ${s.oneDayOnly} more seen on one day only` : base;
}

function foldLabels(s: Section, initial: number) {
  return s.kind === 'low-relevance'
    ? { showLabel: `Show ${f.plural(s.stories.length, 'story', 'stories')}`, hideLabel: 'Hide' }
    : { showLabel: `Show ${s.stories.length - initial} more`, hideLabel: 'Show fewer' };
}

// "All 28 in Iran →": the same report filtered to that tag. Only on unfiltered pages, where a section is a tag,
// and only when the section has more than it shows.
function allLink(s: Section, ctx: Ctx, short: boolean) {
  if (ctx.report.tag || s.kind !== 'tag' || s.total <= PER_SECTION) return undefined;
  return <Link href={ctx.href({ tag: s.key })}>{short ? `All ${s.total} →` : `All ${s.total} in ${s.label} →`}</Link>;
}

function lastSeenText(t: string, report: Report): string {
  const inPeriod = t >= report.window.start && t < report.window.end;
  return inPeriod ? f.time(t) : f.dayMonthTime(t);
}

function storyLink(id: number, ctx: Ctx) {
  return storyHref(id, { period: ctx.period, tag: ctx.state.tag, date: ctx.state.date });
}

function Tags({ s, ctx }: { s: ReportStory; ctx: Ctx }) {
  return (
    <div className="tags">
      {s.tags.map((t) => (
        <span key={t.id} className={`${t.relevance >= 7 ? 'tag-strong' : 'tag-weak'}${t.id === ctx.state.tag ? ' tag-current' : ''}`}>
          {t.label} <span className="mono">{t.relevance}</span>
        </span>
      ))}
    </div>
  );
}

function newEvidenceText(s: ReportStory, ctx: Ctx): string {
  return ctx.period === 'weekly' ? `${s.newEvidence} new on ${f.weekday(ctx.report.days.at(-1)!)}` : `+${s.newEvidence} new in 24 h`;
}

const concText = (s: ReportStory) => s.concentration && `${s.concentration.items} of ${s.concentration.totalItems} items from ${f.sourceName(s.concentration.source)}`;

// ── list view ───────────────────────────────────────────────────────────

function ListSection({ s, ctx }: { s: Section; ctx: Ctx }) {
  const weekly = ctx.period === 'weekly';
  const low = s.kind === 'low-relevance';
  const initial = low ? 0 : PER_SECTION;
  const rows = s.stories.map((story, i) => <ListRow key={story.id} s={story} lead={i === 0 && !low && !!story.summary} ctx={ctx} />);

  return (
    <section className="section">
      <div className="row-grid section-head">
        <div className="section-name">
          <h2>{s.label}</h2>
          <span className="section-meta">{sectionMeta(s, weekly)}</span>
        </div>
        <span className="col-label">Support</span>
        {weekly ? (
          <div className="day-initials">{ctx.report.days.map((d) => <span key={d}>{f.initial(d)}</span>)}</div>
        ) : (
          <span className="col-label">Last seen</span>
        )}
      </div>
      {low && <div className="section-note">Low tag relevance is often a wrong tag. Folded by default.</div>}
      <Fold items={rows} initial={initial} {...foldLabels(s, initial)} after={<WeakList s={s} ctx={ctx} />} aside={allLink(s, ctx, false)} />
    </section>
  );
}

function ListRow({ s, lead, ctx }: { s: ReportStory; lead: boolean; ctx: Ctx }) {
  const conc = concText(s);
  return (
    <article className="row-grid story-row">
      <span className="rank">{s.rank}</span>
      <div style={{ minWidth: 0 }}>
        <Link href={storyLink(s.id, ctx)} className={`story-title${lead ? ' lead' : ''}`}>{s.title}</Link>
        {lead && <p className="story-summary">{s.summary}</p>}
        <Tags s={s} ctx={ctx} />
      </div>
      <div className="support">
        <Squares news={s.newsSources} social={s.socialSources} size={9} />
        <div><span className="mono">{s.newsSources + s.socialSources}</span> sources · <span className="mono">{s.evidence}</span> evidence</div>
        <div className="support-new">{newEvidenceText(s, ctx)}</div>
        {conc && <div className="warn">{conc}</div>}
      </div>
      {ctx.period === 'weekly' ? (
        <div className="last-seen">
          <Strip values={s.evidencePerDay} width={126} height={28} />
          <div className="small-ink2">active {s.evidencePerDay.filter((n) => n > 0).length} of {s.evidencePerDay.length} days</div>
          <div className="small-muted">since {f.dayMonth(s.firstSeen)}</div>
        </div>
      ) : (
        <div className="last-seen">
          <div className="mono">{lastSeenText(s.lastSeen, ctx.report)}</div>
          <div className="small-muted">first seen {f.dayMonth(s.firstSeen)}</div>
        </div>
      )}
    </article>
  );
}

function WeakList({ s, ctx }: { s: Section; ctx: Ctx }) {
  if (!s.weak || s.weak.total === 0) return null;
  return (
    <div className="weak-block">
      {s.weak.stories.map((w) => (
        <div key={w.id} className="row-grid weak-row">
          <span />
          <Link href={storyLink(w.id, ctx)}>{w.title}</Link>
          <WeakSource w={w} />
          <span className="mono muted" style={{ fontSize: 12 }}>{lastSeenText(w.lastSeen, ctx.report)}</span>
        </div>
      ))}
      <div className="weak-more">
        {f.plural(s.weak.total, 'single-source story', 'single-source stories')} in {s.label}.{' '}
        {!ctx.report.tag && s.kind === 'tag' && s.weak.total > s.weak.stories.length && (
          <Link href={ctx.href({ tag: s.key, weak: true })} className="accent">Browse</Link>
        )}
      </div>
    </div>
  );
}

function WeakSource({ w }: { w: WeakStory }) {
  return (
    <div className="weak-src">
      <Squares news={w.sourceType === 'news' ? 1 : 0} social={w.sourceType === 'social' ? 1 : 0} size={9} weak />
      {f.sourceName(w.source)}
    </div>
  );
}

// ── grid view ───────────────────────────────────────────────────────────

function Tile({ s, ctx }: { s: Section; ctx: Ctx }) {
  const low = s.kind === 'low-relevance';
  const initial = low ? 0 : PER_SECTION;
  const rows = s.stories.map((story) => <TileRow key={story.id} s={story} ctx={ctx} />);
  const weak = s.weak && s.weak.total > 0 && (
    <div className="tile-weak">
      {s.weak.stories.map((w) => (
        <div key={w.id} className="tile-weak-row">
          <Link href={storyLink(w.id, ctx)}>{w.title}</Link>
          <div className="weak-src">
            <Squares news={w.sourceType === 'news' ? 1 : 0} social={w.sourceType === 'social' ? 1 : 0} size={7} weak />
            {f.sourceName(w.source)}
            <span className="mono" style={{ marginLeft: 'auto' }}>{lastSeenText(w.lastSeen, ctx.report)}</span>
          </div>
        </div>
      ))}
      <div className="small-muted" style={{ paddingTop: 7 }}>{f.plural(s.weak.total, 'single-source story', 'single-source stories')} in {s.label}.</div>
    </div>
  );

  return (
    <section className="tile">
      <div className="tile-head">
        <h2 className="label-caps">{s.label}</h2>
        <span className="mono">{s.total}</span>
      </div>
      <div className="tile-meta">{sectionMeta(s, ctx.period === 'weekly')}</div>
      {low && <div className="small-muted warn">Low tag relevance is often a wrong tag. Folded by default.</div>}
      <Fold items={rows} initial={initial} {...foldLabels(s, initial)} after={weak || undefined} aside={allLink(s, ctx, true)} />
    </section>
  );
}

function TileRow({ s, ctx }: { s: ReportStory; ctx: Ctx }) {
  const conc = concText(s);
  return (
    <article className="tile-row">
      <span className="rank">{s.rank}</span>
      <div style={{ minWidth: 0 }}>
        <Link href={storyLink(s.id, ctx)} className="tile-title">{s.title}</Link>
        <div className="tile-line">
          <Squares news={s.newsSources} social={s.socialSources} size={7} />
          <span><span className="mono">{s.newsSources + s.socialSources}</span> src · <span className="mono">{s.evidence}</span> ev</span>
          <span className="end">
            {ctx.period === 'weekly' ? <Strip values={s.evidencePerDay} width={70} height={16} /> : <span className="mono">{lastSeenText(s.lastSeen, ctx.report)}</span>}
          </span>
        </div>
        {conc && <div className="warn" style={{ fontSize: 12, marginTop: 4 }}>{conc}</div>}
      </div>
    </article>
  );
}

// ── tags that didn't get a section ──────────────────────────────────────

function OtherSubjects({ ctx }: { ctx: Ctx }) {
  const shown = new Set(ctx.report.sections.map((s) => s.key));
  const others = ctx.report.tags.filter((t) => !shown.has(t.tag.id));
  if (others.length === 0) return null;
  return (
    <div className="others">
      <span className="label-caps">Other subjects</span>
      {others.slice(0, OTHER_SUBJECTS).map((t) => (
        <Link key={t.tag.id} href={ctx.href({ tag: t.tag.id })}>
          {t.tag.label} <span className="mono muted">{t.stories}</span>
        </Link>
      ))}
      {others.length > OTHER_SUBJECTS && <span className="muted">+ {others.length - OTHER_SUBJECTS} more</span>}
    </div>
  );
}

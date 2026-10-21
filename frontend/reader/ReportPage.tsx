// Daily and Weekly: one layout, sections by subject, as a list or a grid.
import Link from 'next/link';
import type { Period, Report, ReportStory, Section } from '../../api/contract';
import { getReport } from '../lib/api';
import * as f from '../lib/format';
import { reportHref, reportKeyOf, reportLinks, reportTitle, storyHref, type ReportState } from '../lib/urls';
import { Fold } from './Fold';
import { Header } from './Header';
import { Strip } from './marks';
import { OutsideStories } from './OutsideStories';

const PER_SECTION = 4; // stories shown before "Show N more"

interface Ctx {
  period: Period;
  report: Report;
  state: ReportState;
  href: (patch: Partial<ReportState>) => string;
}

export async function ReportPage({ period, state }: { period: Period; state: ReportState }) {
  const report = await getReport(period, state);
  const href = (patch: Partial<ReportState>) => reportHref(period, { ...state, ...patch });
  const ctx: Ctx = { period, report, state, href };
  const weekly = period === 'weekly';

  return (
    <>
      <Header place={{ section: 'reports', report: reportKeyOf(period, state.tag) }} reportLinks={reportLinks(state)} />

      <div className="head">
        <div className="head-title">
          <h1>{reportTitle(period, report.tag)}</h1>
          <DayTabs ctx={ctx} />
          <div className="segmented" role="group" aria-label="Layout">
            <Link href={href({ view: 'list' })} aria-current={state.view !== 'grid' ? 'true' : undefined}>
              List
            </Link>
            <Link href={href({ view: 'grid' })} aria-current={state.view === 'grid' ? 'true' : undefined}>
              Grid
            </Link>
          </div>
        </div>
      </div>

      <div className="page">
        <main style={{ minWidth: 0 }}>
          {report.sections.length === 0 && (
            <div className="empty">
              {report.tag ? `No stories tagged ${report.tag.label} in this period.` : 'No stories in this period.'}
            </div>
          )}
          {state.view === 'grid' ? (
            <div className="tiles">
              {report.sections.map((s) => (
                <Tile key={s.key} s={s} ctx={ctx} />
              ))}
            </div>
          ) : (
            report.sections.map((s) => <ListSection key={s.key} s={s} ctx={ctx} />)
          )}
          <OutsideStories
            items={report.outside.items.map((i) => ({
              ...i,
              when: weekly ? f.dayMonthTime(i.publishedAt) : f.time(i.publishedAt),
            }))}
            tag={report.tag}
          />
        </main>
      </div>
    </>
  );
}

// ── day tabs ────────────────────────────────────────────────────────────

const DAY_TABS = 3;

// [Today] [Yesterday] [Sat 3 Oct], counted back from the latest date with data (weekly: in weeks).
// "Today"/"This week" only when that latest date really is today's; otherwise the tabs show dates.
function DayTabs({ ctx }: { ctx: Ctx }) {
  const { report, period, href } = ctx;
  const step = period === 'weekly' ? 7 : 1;
  const today = f.cutoffToday();
  const label = (date: string) => {
    if (period === 'weekly') {
      if (date === today) return 'This week';
      if (date === f.shiftDate(today, -7)) return 'Last week';
      return `Week to ${f.dayMonth(date)}`;
    }
    if (date === today) return 'Today';
    if (date === f.shiftDate(today, -1)) return 'Yesterday';
    return f.weekdayDayMonth(date);
  };
  const dates = Array.from({ length: DAY_TABS }, (_, i) => f.shiftDate(report.latest, -i * step));
  return (
    <div className="segmented days" role="group" aria-label={period === 'weekly' ? 'Week' : 'Day'}>
      {dates.map((d) => (
        <Link
          key={d}
          href={href({ date: d === report.latest ? undefined : d })}
          aria-current={d === report.date ? 'true' : undefined}
        >
          {label(d)}
        </Link>
      ))}
    </div>
  );
}

// ── shared pieces ───────────────────────────────────────────────────────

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

// List rows: rank | story | support, plus the 7-day strip on weekly.
const rowGrid = (ctx: Ctx) => (ctx.period === 'weekly' ? 'row-grid' : 'row-grid daily');

function storyLink(id: number, ctx: Ctx) {
  return storyHref(id, { period: ctx.period, tag: ctx.state.tag, date: ctx.state.date });
}

function Tags({ s, ctx }: { s: ReportStory; ctx: Ctx }) {
  return (
    <div className="tags">
      {s.tags.map((t) => (
        <span
          key={t.id}
          className={`${t.relevance >= 7 ? 'tag-strong' : 'tag-weak'}${t.id === ctx.state.tag ? ' tag-current' : ''}`}
        >
          {t.label} <span className="mono">{t.relevance}</span>
        </span>
      ))}
    </div>
  );
}

function newEvidenceText(s: ReportStory, ctx: Ctx): string {
  return ctx.period === 'weekly'
    ? `${s.newEvidence} new on ${f.weekday(ctx.report.days.at(-1)!)}`
    : `+${s.newEvidence} new in 24 h`;
}

const concText = (s: ReportStory) =>
  s.concentration &&
  `${s.concentration.items} of ${s.concentration.totalItems} items from ${f.sourceName(s.concentration.source)}`;

// ── list view ───────────────────────────────────────────────────────────

function ListSection({ s, ctx }: { s: Section; ctx: Ctx }) {
  const weekly = ctx.period === 'weekly';
  const low = s.kind === 'low-relevance';
  const initial = low ? 0 : PER_SECTION;
  const rows = s.stories.map((story, i) => (
    <ListRow key={story.id} s={story} lead={i === 0 && !low && !!story.summary} ctx={ctx} />
  ));

  return (
    <section className="section">
      <div className={`${rowGrid(ctx)} section-head`}>
        <div className="section-name">
          <h2 className="section-title">{s.label}</h2>
          <span className="section-count">{s.total}</span>
        </div>
        <span className="col-label">Support</span>
        {weekly && (
          <div className="day-initials">
            {ctx.report.days.map((d) => (
              <span key={d}>{f.initial(d)}</span>
            ))}
          </div>
        )}
      </div>
      {low && <div className="section-note">Low tag relevance is often a wrong tag. Folded by default.</div>}
      <Fold
        items={rows}
        initial={initial}
        {...foldLabels(s, initial)}
        after={<WeakList s={s} ctx={ctx} />}
        aside={allLink(s, ctx, false)}
      />
    </section>
  );
}

function ListRow({ s, lead, ctx }: { s: ReportStory; lead: boolean; ctx: Ctx }) {
  const conc = concText(s);
  return (
    <article className={`${rowGrid(ctx)} story-row`}>
      <span className="rank">{s.rank}</span>
      <div style={{ minWidth: 0 }}>
        <Link href={storyLink(s.id, ctx)} className={`story-title${lead ? ' lead' : ''}`}>
          {s.title}
        </Link>
        {lead && <p className="story-summary">{s.summary}</p>}
        <Tags s={s} ctx={ctx} />
      </div>
      <div className="support">
        <div>
          <span className="mono">{s.newsSources + s.socialSources}</span> sources ·{' '}
          <span className="mono">{s.evidence}</span> evidence
        </div>
        <div className="support-new">{newEvidenceText(s, ctx)}</div>
        {conc && <div className="warn">{conc}</div>}
      </div>
      {ctx.period === 'weekly' && (
        <div className="last-seen">
          <Strip values={s.evidencePerDay} width={126} height={28} />
          <div className="small-ink2">
            active {s.evidencePerDay.filter((n) => n > 0).length} of {s.evidencePerDay.length} days
          </div>
          <div className="small-muted">since {f.dayMonth(s.firstSeen)}</div>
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
        <div key={w.id} className={`${rowGrid(ctx)} weak-row`}>
          <span />
          <Link href={storyLink(w.id, ctx)}>{w.title}</Link>
          <div className="weak-src">{f.sourceName(w.source)}</div>
        </div>
      ))}
      <div className="weak-more">
        {f.plural(s.weak.total, 'single-source story', 'single-source stories')} in {s.label}.{' '}
        {!ctx.report.tag && s.kind === 'tag' && s.weak.total > s.weak.stories.length && (
          <Link href={ctx.href({ tag: s.key, weak: true })} className="accent">
            Browse
          </Link>
        )}
      </div>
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
          <div className="weak-src">{f.sourceName(w.source)}</div>
        </div>
      ))}
      <div className="small-muted" style={{ paddingTop: 7 }}>
        {f.plural(s.weak.total, 'single-source story', 'single-source stories')} in {s.label}.
      </div>
    </div>
  );

  return (
    <section className="tile">
      <div className="tile-head">
        <h2 className="label-caps section-title">{s.label}</h2>
        <span className="section-count">{s.total}</span>
      </div>
      {low && <div className="small-muted warn">Low tag relevance is often a wrong tag. Folded by default.</div>}
      <Fold
        items={rows}
        initial={initial}
        {...foldLabels(s, initial)}
        after={weak || undefined}
        aside={allLink(s, ctx, true)}
      />
    </section>
  );
}

function TileRow({ s, ctx }: { s: ReportStory; ctx: Ctx }) {
  const conc = concText(s);
  return (
    <article className="tile-row">
      <span className="rank">{s.rank}</span>
      <div style={{ minWidth: 0 }}>
        <Link href={storyLink(s.id, ctx)} className="tile-title">
          {s.title}
        </Link>
        <div className="tile-line">
          <span>
            <span className="mono">{s.newsSources + s.socialSources}</span> src ·{' '}
            <span className="mono">{s.evidence}</span> ev
          </span>
          {ctx.period === 'weekly' && (
            <span className="end">
              <Strip values={s.evidencePerDay} width={70} height={16} />
            </span>
          )}
        </div>
        {conc && (
          <div className="warn" style={{ fontSize: 12, marginTop: 4 }}>
            {conc}
          </div>
        )}
      </div>
    </article>
  );
}

// The weekly report: one job behind one lease, once a week. It reads the newest daily digest of each of the seven days that end
// on the week's last one, groups each desk's points across the days into storylines with the model (map), works out each
// storyline's severity, regions and sources from the items behind it (plain code), has the model write the top of the report
// (reduce), checks every reference, and stores the report in weekly_digests. It reads no items from the database: a storyline
// refers to daily points, and those refer to items. If anything fails before the insert, nothing is saved.
import { z } from 'zod';
import { tagLabel } from '../../api/lib/tags';
import { mapLimited } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { insertWeekly, topicFilter } from '../../store/weekly-topic';
import { EFFORT, MODELS, PIPELINE, PROMPTS, WEEKLY_TOPICS } from '../config';
import { clip, loadPrompt } from '../items';
import { isAnswerError } from '../lib/llm-error';
import { callJson } from '../lib/openrouter';
import { dropLease, takeLease } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { fillToMin, orderTop, overBar, poolFor, scaledCount } from '../lib/top';
import { ReportContent } from './report-schema';
import { windowOfDate } from './report';
import { WeeklyContent } from './weekly-schema';

const LEASE_NAME = 'weekly';
const LEASE_SECONDS = 45 * 60;

// ── when a weekly report is due ─────────────────────────────────────────

const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// The week that last ended: the latest `dayUtc` (0 = Sunday) at `hourUtc` that is not after `now`. Its date is the date of the
// last daily report in the week (the report of that date covers up to 06:00 UTC on it), and the week is the 7 dates ending there.
export function weeklyWindow(
  now: Date,
  dayUtc = PIPELINE.weeklyDayUtc,
  hourUtc = PIPELINE.weeklyHourUtc,
): { weekEnd: string; dates: string[] } {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  while (at.getUTCDay() !== dayUtc || at > now) at.setUTCDate(at.getUTCDate() - 1);
  return weekEndingOn(at.toISOString().slice(0, 10));
}

export function weekEndingOn(weekEnd: string, days = PIPELINE.weeklyDays): { weekEnd: string; dates: string[] } {
  return { weekEnd, dates: Array.from({ length: days }, (_, i) => addDays(weekEnd, i - days + 1)) };
}

// True when the week that last ended has no report yet and the daily report of its last day exists (the weekly is built on it).
export async function weeklyDue(now = new Date(), topic?: string): Promise<boolean> {
  const { weekEnd } = weeklyWindow(now);
  const [done] =
    await sql`SELECT 1 FROM weekly_digests WHERE week_end = ${weekEnd}::date ${(await topicFilter(topic)).where} LIMIT 1`;
  if (done) return false;
  const [daily] = await sql`SELECT 1 FROM digests WHERE date = ${weekEnd}::date LIMIT 1`;
  return !!daily;
}

// ── reading the daily reports ───────────────────────────────────────────

// An item behind a daily point, as the daily report keeps it.
export interface DailyItem {
  key: string; // "<digestId>/<item key>": distinct across the week's reports
  kind: string;
  source: string;
  importance: number;
  scopes: string[];
  title?: string; // the item's title, or the start of its summary (what a citation shows)
  published?: string; // the UTC day the item was published, YYYY-MM-DD: the real day of what it says, unlike a point's day
  summary?: string; // a short summary of what the item says
}

interface DailyPoint {
  ref: string; // what the model sees: w1, w2…
  digestId: number;
  date: string;
  desk: string;
  label: string;
  pointId: string;
  headline: string;
  text: string;
  items: DailyItem[];
}

interface Week {
  days: { date: string; digestId: number }[];
  points: DailyPoint[];
}

// The points of some daily digests (rows of the digests table), oldest day first.
function pointsOf(rows: { id: number; date: string; content: unknown }[], log: (m: string) => void): Week {
  const days: Week['days'] = [];
  const points: DailyPoint[] = [];
  for (const row of rows) {
    const parsed = ReportContent.safeParse(row.content);
    if (!parsed.success) {
      log(`weekly: the daily report of ${row.date} (id ${row.id}) does not match the report schema, left out`);
      continue;
    }
    const report = parsed.data;
    days.push({ date: row.date, digestId: row.id });
    for (const section of report.sections)
      for (const p of section.points) {
        const items = p.items.flatMap((id) => {
          const it = report.items[id];
          return it
            ? [
                {
                  key: `${row.id}/${id}`,
                  kind: it.kind,
                  source: it.source,
                  importance: it.importance,
                  scopes: it.scopes,
                  title: it.title || clip(it.summary, 120),
                  published: it.publishedAt.slice(0, 10),
                  summary: clip(it.summary, 220),
                },
              ]
            : [];
        });
        points.push({
          ref: `w${points.length + 1}`,
          digestId: row.id,
          date: row.date,
          desk: section.desk,
          label: section.label,
          pointId: p.id,
          headline: p.headline,
          text: p.text,
          items,
        });
      }
  }
  return { days, points };
}

// The newest daily digest of each date, oldest day first, and all their points.
async function readWeek(dates: string[], log: (m: string) => void): Promise<Week> {
  const rows = await sql<{ id: number; date: string; content: unknown }[]>`
    SELECT DISTINCT ON (date) id::int, date::text, content FROM digests
    WHERE date::text = ANY(${dates}::text[]) ORDER BY date, id DESC`;
  return pointsOf(rows, log);
}

// ── what the items say about a storyline (plain code, no model) ─────────

export interface Facts {
  severity?: number;
  regions: string[];
  sources: { news: number; tweets: number; reddit: number; chan: number; forums: number; names: string[] };
}

export function factsOf(points: { items: DailyItem[] }[]): Facts {
  const items = new Map<string, DailyItem>();
  for (const p of points) for (const it of p.items) items.set(it.key, it);
  const all = [...items.values()];

  const countries = new Map<string, number>();
  const names = new Map<string, number>();
  const sources = { news: 0, tweets: 0, reddit: 0, chan: 0, forums: 0 };
  for (const it of all) {
    for (const s of new Set(it.scopes)) if (s.startsWith('country:')) countries.set(s, (countries.get(s) ?? 0) + 1);
    names.set(it.source, (names.get(it.source) ?? 0) + 1);
    if (it.kind === 'news_article') sources.news++;
    else if (it.kind === 'tweet') sources.tweets++;
    else if (it.kind === 'chan_post') sources.chan++;
    else if (it.kind === 'forum_comment') sources.forums++;
    else sources.reddit++;
  }
  const top = (m: Map<string, number>, n: number) =>
    [...m]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, n)
      .map(([k]) => k);
  return {
    severity: all.length ? Math.max(...all.map((i) => i.importance)) : undefined,
    regions: top(countries, 3).map(tagLabel),
    sources: { ...sources, names: top(names, 4) },
  };
}

// ── a topic weekly: the same daily reports, the points about one topic ──

// The daily points about a topic: those with at least one item tagged with the topic's scope, whatever desk the daily put them in.
// Each keeps only its tagged items, so the severity, the sources and the citations of the topic's report are about the topic.
export function topicPoints(points: DailyPoint[], scope: string): DailyPoint[] {
  return points.flatMap((p) => {
    const items = p.items.filter((it) => it.scopes.includes(scope));
    return items.length ? [{ ...p, items }] : [];
  });
}

// ── the model's steps ───────────────────────────────────────────────────

const SectionAnswer = z.strictObject({
  storylines: z.array(z.strictObject({ headline: z.string(), text: z.string(), points: z.array(z.string()) })),
});
const GroupingAnswer = z.strictObject({
  groups: z.array(z.strictObject({ headline: z.string(), points: z.array(z.string()) })),
});
const TopicGroupingAnswer = z.strictObject({
  groups: z.array(z.strictObject({ headline: z.string(), subcategory: z.string(), points: z.array(z.string()) })),
});
const StorylineAnswer = z.strictObject({ headline: z.string(), text: z.string() });
const ClaimsAnswer = z.strictObject({
  claims: z.array(z.strictObject({ text: z.string(), sources: z.array(z.string()) })),
});
const ClaimList = z.array(z.strictObject({ text: z.string(), sources: z.array(z.string()) }));
const TopicBriefAnswer = z.strictObject({ summary: ClaimList, themes: ClaimList, bottom_line: ClaimList });
const SummaryAnswer = z.strictObject({
  summary: z.string(),
  section_order: z.array(z.string()),
  top: z.array(z.string()),
});

interface Storyline {
  headline: string;
  text: string;
  points: DailyPoint[];
}

const short = (date: string) => date.slice(5); // 10-07

// What the model is told a point's day is. A daily report is named by the day its window ENDS (at the report hour, 06:00 UTC), so what it says happened on that
// day or the day before: the label says "reported", and the prompts say the same. The real day of an item is its `published` day, shown with each source.
const reportedOn = (date: string) => `reported ${short(date)}`;

function renderPoints(points: DailyPoint[]): string {
  return points.map((p) => `[${p.ref}] ${reportedOn(p.date)} · ${p.headline}\n${clip(p.text, 400)}`).join('\n\n');
}

const renderHeadlines = (points: DailyPoint[]) =>
  points.map((p) => `[${p.ref}] ${reportedOn(p.date)} · ${p.headline}`).join('\n');

// A point the model left out, or a whole chunk it could not answer: one storyline per point, with the point's own text.
const mechanical = (p: DailyPoint): Storyline => ({ headline: p.headline, text: p.text, points: [p] });

// What the model returned, kept to points we sent, each once (the first group that names it wins).
function resolve(refs: string[], chunk: Map<string, DailyPoint>, used: Set<string>): DailyPoint[] {
  const points = [...new Set(refs)].flatMap((ref) => (chunk.has(ref) && !used.has(ref) ? [chunk.get(ref)!] : []));
  points.forEach((p) => used.add(p.ref));
  return points;
}

// Keep only what refers to points we sent, each point once; whatever the model left out becomes its own storyline.
export function cleanStorylines(answer: z.infer<typeof SectionAnswer>, chunk: DailyPoint[]): Storyline[] {
  const byRef = new Map(chunk.map((p) => [p.ref, p]));
  const used = new Set<string>();
  const out: Storyline[] = [];
  for (const s of answer.storylines) {
    if (!s.headline.trim() || !s.text.trim()) continue;
    const points = resolve(s.points, byRef, used);
    if (points.length) out.push({ headline: clip(s.headline.trim(), 200), text: clip(s.text.trim(), 2000), points });
  }
  for (const p of chunk) if (!used.has(p.ref)) out.push(mechanical(p));
  return out;
}

// The same for the grouping call of a big desk: groups of points with a headline, not yet a text.
export function cleanGroups(
  answer: z.infer<typeof GroupingAnswer>,
  all: DailyPoint[],
): { headline: string; points: DailyPoint[] }[] {
  const byRef = new Map(all.map((p) => [p.ref, p]));
  const used = new Set<string>();
  const out: { headline: string; points: DailyPoint[] }[] = [];
  for (const g of answer.groups) {
    if (!g.headline.trim()) continue;
    const points = resolve(g.points, byRef, used);
    if (points.length) out.push({ headline: clip(g.headline.trim(), 200), points });
  }
  for (const p of all) if (!used.has(p.ref)) out.push({ headline: p.headline, points: [p] });
  return out;
}

// The grouping call of a topic weekly: groups as for a big desk, each filed under a subcategory (an unknown one becomes "other").
export function cleanTopicGroups(
  answer: z.infer<typeof TopicGroupingAnswer>,
  all: DailyPoint[],
  subcategories: string[],
): { headline: string; subcategory: string; points: DailyPoint[] }[] {
  const sub = new Map<string, string>();
  const groups = cleanGroups({ groups: answer.groups.map((g) => ({ headline: g.headline, points: g.points })) }, all);
  // cleanGroups drops groups without a headline and adds left-out points as groups of their own: find each group's subcategory by its first point.
  for (const g of answer.groups)
    for (const ref of g.points)
      if (!sub.has(ref)) sub.set(ref, subcategories.includes(g.subcategory) ? g.subcategory : 'other');
  return groups.map((g) => ({ ...g, subcategory: sub.get(g.points[0]!.ref) ?? 'other' }));
}

// ── citations ───────────────────────────────────────────────────────────

const KIND_NAME: Record<string, string> = {
  news_article: 'news',
  tweet: 'tweet',
  reddit_post: 'reddit post',
  reddit_comment: 'reddit comment',
  chan_post: '4chan post',
  forum_comment: 'forum comment',
};

// One source as the model reads it: "s3 · news · bbc · importance 8 · published 10-29 · Title — what it says" (the day only when it is known).
const sourceLine = (id: string, it: DailyItem) =>
  `${id} · ${KIND_NAME[it.kind] ?? it.kind} · ${it.source} · importance ${it.importance} · ${it.published ? `published ${short(it.published)} · ` : ''}${it.title ?? ''}${it.summary ? ` — ${it.summary}` : ''}`;

// The points of a storyline, each followed by its `perPoint` most important sources (an item behind several points is shown once).
// `byId` says which item each id (s1, s2…) is: the only ids a citation may use.
export function offerSources(points: DailyPoint[], perPoint: number): { user: string; byId: Map<string, DailyItem> } {
  const byId = new Map<string, DailyItem>();
  const seen = new Set<string>();
  const blocks = points.map((p) => {
    const best = [...p.items]
      .sort((a, b) => b.importance - a.importance)
      .filter((it) => !seen.has(it.key))
      .slice(0, perPoint);
    const lines = best.map((it) => {
      seen.add(it.key);
      const id = `s${byId.size + 1}`;
      byId.set(id, it);
      return sourceLine(id, it);
    });
    return [`${reportedOn(p.date)} · ${p.headline}`, clip(p.text, 400), ...lines].join('\n');
  });
  return { user: blocks.join('\n\n'), byId };
}

const FUTURE =
  /\b(will|would|expected|scheduled|deadline|due|plans?|planned|until|start date|set for|set to|before)\b/i;
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

// The days a sentence names ("October 29", "29 October", "Oct. 29") that come AFTER every source that backs it was published. A sentence cannot say that something
// happened after all of its evidence existed: it is the label of a daily report taken for the day of the event (one weekly said "On October 30" of a
// post published on the 29th). Days are read in the year of the latest source. Warn-only: the text is kept. A sentence about the future (a start date, a deadline,
// "will", "expected") is left alone, which still lets some future days through as warnings ("to remediate by October 29").
export function datesAfterSources(text: string, published: string[]): string[] {
  const days = published.filter(Boolean).sort();
  const latest = days.at(-1);
  if (!latest) return [];
  const year = Number(latest.slice(0, 4));
  // Whole month names, or the usual abbreviations with an optional dot: "declared 12" is not "Dec 12".
  const names = [...MONTHS, ...MONTHS.map((m) => m.slice(0, 3)), 'sept'].sort((a, b) => b.length - a.length).join('|');
  const rx = new RegExp(
    `\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(${names})\\b\\.?|(${names})\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b)`,
    'gi',
  );
  if (FUTURE.test(text)) return [];
  const late = new Set<string>();
  for (const m of text.matchAll(rx)) {
    const name = (m[2] ?? m[3])!;
    if (name.toLowerCase() === 'may' && name !== 'May') continue; // the verb: "may 5 people"
    const day = Number(m[1] ?? m[4]);
    const month = MONTHS.findIndex((x) => x.startsWith(name.toLowerCase().slice(0, 3))) + 1;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (day >= 1 && day <= 31 && iso > latest) late.add(iso);
  }
  return [...late].sort();
}

// What the model returned, kept to sentences with text and to sources it was offered (each once, at most 3), as item keys.
export function cleanClaims(
  claims: { text: string; sources: string[] }[],
  byId: Map<string, DailyItem>,
): { text: string; sources: string[] }[] {
  return claims.flatMap((c) => {
    const text = c.text.trim();
    if (!text) return [];
    const sources = [...new Set(c.sources)].flatMap((id) => (byId.has(id) ? [byId.get(id)!.key] : [])).slice(0, 3);
    return [{ text, sources }];
  });
}

export type Claim = { text: string; sources: string[] };
type Ask = <T extends z.ZodType>(system: string, user: string, schema: T, schemaName: string) => Promise<z.infer<T>>;

// The model calls of one job, and what they cost (each is also recorded in llm_spend).
export function modelCalls(): { ask: Ask; cost: () => number } {
  let cost = 0;
  const record = recordSpend('report', MODELS.report);
  const ask: Ask = (system, user, schema, schemaName) =>
    callJson({
      model: MODELS.report,
      effort: EFFORT.report,
      system,
      user,
      schema,
      schemaName,
      onUsage: async (u) => {
        cost += u.costUsd;
        await record(u);
      },
    });
  return { ask, cost: () => cost };
}

export interface TopStoryline {
  id: string;
  headline: string;
  severity?: number;
  points: DailyPoint[];
}

// Citations for the top storylines and the week in brief (the last step of the weekly).
//  - A top storyline: the model sees the storyline's daily points (the first PIPELINE.weeklyTextPoints, oldest day first), each
//    with its weeklyCitedItemsPerPoint most important sources, and writes the storyline again, a source or more for each sentence.
//  - The brief: the model sees each top storyline's headline and severity and its weeklyBriefItemsPerStoryline most important
//    sources over all its points, not the points' texts, and writes the week in brief.
// A call that gives no usable answer leaves its text out of the result (the caller keeps the plain text); a provider failure throws.
export async function citeTop(
  top: TopStoryline[],
  ask: Ask,
  log: (m: string) => void,
  topic?: { label: string },
): Promise<{ claimsOf: Map<string, Claim[]>; summaryClaims?: Claim[]; themes?: Claim[]; bottomLine?: Claim[] }> {
  const claimsOf = new Map<string, Claim[]>();
  await mapLimited(top, PIPELINE.weeklyConcurrency, async (x) => {
    const offered = offerSources(x.points.slice(0, PIPELINE.weeklyTextPoints), PIPELINE.weeklyCitedItemsPerPoint);
    try {
      const a = await ask(loadPrompt(PROMPTS.weeklyCited), offered.user, ClaimsAnswer, 'weekly_cited_storyline');
      const claims = cleanClaims(a.claims, offered.byId);
      const published = new Map([...offered.byId.values()].map((it) => [it.key, it.published ?? '']));
      for (const c of claims) {
        const late = datesAfterSources(
          c.text,
          c.sources.map((k) => published.get(k) ?? ''),
        );
        if (late.length)
          log(
            `weekly ${x.id}: a sentence names ${late.join(', ')}, after every source it cites was published: "${c.text.slice(0, 90)}"`,
          );
      }
      if (claims.length) claimsOf.set(x.id, claims);
    } catch (e) {
      if (!isAnswerError(e)) throw e;
      log(`weekly ${x.id}: unusable cited answer, plain text kept (${(e as Error).message})`);
    }
  });

  const offered = { byId: new Map<string, DailyItem>(), blocks: [] as string[] };
  for (const x of top) {
    const best = new Map<string, DailyItem>();
    for (const p of x.points) for (const it of p.items) best.set(it.key, it);
    const lines = [...best.values()]
      .sort((a, b) => b.importance - a.importance)
      .slice(0, PIPELINE.weeklyBriefItemsPerStoryline)
      .map((it) => {
        const sid = `s${offered.byId.size + 1}`;
        offered.byId.set(sid, it);
        return sourceLine(sid, it);
      });
    offered.blocks.push([`${x.id} · [${x.severity ?? '?'}] ${x.headline}`, ...lines].join('\n'));
  }
  let summaryClaims: Claim[] | undefined;
  let themes: Claim[] | undefined;
  let bottomLine: Claim[] | undefined;
  if (offered.byId.size && topic) {
    // A topic weekly also has its key themes and a bottom line, written in the same call as the summary.
    try {
      const a = await ask(
        loadPrompt(PROMPTS.weeklyTopicBrief, { TOPIC: topic.label }),
        offered.blocks.join('\n\n'),
        TopicBriefAnswer,
        'weekly_topic_brief',
      );
      summaryClaims = cleanClaims(a.summary, offered.byId);
      themes = cleanClaims(a.themes, offered.byId);
      bottomLine = cleanClaims(a.bottom_line, offered.byId);
      if (!summaryClaims.length) summaryClaims = undefined;
      if (!themes.length) themes = undefined;
      if (!bottomLine.length) bottomLine = undefined;
    } catch (e) {
      if (!isAnswerError(e)) throw e;
      log(`weekly brief: unusable cited answer, the plain summary is kept (${(e as Error).message})`);
    }
  } else if (offered.byId.size) {
    try {
      const a = await ask(loadPrompt(PROMPTS.weeklyBrief), offered.blocks.join('\n\n'), ClaimsAnswer, 'weekly_brief');
      const claims = cleanClaims(a.claims, offered.byId);
      if (claims.length) summaryClaims = claims;
    } catch (e) {
      if (!isAnswerError(e)) throw e;
      log(`weekly brief: unusable cited answer, the plain summary is kept (${(e as Error).message})`);
    }
  }
  return { claimsOf, summaryClaims, themes, bottomLine };
}

// ── the job ─────────────────────────────────────────────────────────────

export type WeeklyOutcome =
  | { status: 'done'; weeklyId: number; days: number; points: number; storylines: number; costUsd: number }
  | { status: 'nothing' } // no daily report in the week
  | { status: 'busy' }
  | { status: 'over-budget' }
  | { status: 'failed'; error: string };

// How many storylines were at `bar` or more in each of the `weeks` general weeklies before the week ending `weekEnd` (the newest report
// of each week, newest week first): what this week's count is compared with (PIPELINE.weeklyTop).
async function atBarBefore(weekEnd: string, bar: number, weeks: number): Promise<number[]> {
  const general = await topicFilter();
  const rows = await sql<{ n: number }[]>`
    SELECT n FROM (
      SELECT DISTINCT ON (week_end) week_end,
             (SELECT count(*) FROM jsonb_array_elements(content->'sections') s, jsonb_array_elements(s->'storylines') l
               WHERE (l->>'severity')::int >= ${bar})::int AS n
      FROM weekly_digests WHERE week_end < ${weekEnd}::date ${general.where}
      ORDER BY week_end DESC, id DESC) w
    ORDER BY week_end DESC LIMIT ${weeks}`;
  return rows.map((r) => r.n);
}

// `weekEnd`: the date of the last daily report of the week (default: the week that last ended).
export async function weeklyOnce(
  owner: string,
  opts: { now?: Date; dailyCapUsd?: number; weekEnd?: string; topic?: string; log?: (m: string) => void } = {},
): Promise<WeeklyOutcome> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date();
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget' };
  if (!(await takeLease(LEASE_NAME, owner, LEASE_SECONDS))) return { status: 'busy' };
  try {
    const week = opts.weekEnd ? weekEndingOn(opts.weekEnd) : weeklyWindow(now);
    const topic = opts.topic ? WEEKLY_TOPICS[opts.topic] : undefined;
    if (opts.topic && !topic) return { status: 'failed', error: `unknown topic "${opts.topic}"` };
    const read = await readWeek(week.dates, log);
    const days = read.days;
    const points = topic ? topicPoints(read.points, topic.scope) : read.points;
    if (!points.length) return { status: 'nothing' };
    const { ask, cost } = modelCalls();

    // One storyline written from a group of points. An unusable answer falls back to the group's headline and its first point's text.
    const write = async (desk: string, group: { headline: string; points: DailyPoint[] }): Promise<Storyline> => {
      if (group.points.length === 1) return mechanical(group.points[0]!);
      const shown = group.points.slice(0, PIPELINE.weeklyTextPoints);
      try {
        const a = await ask(
          loadPrompt(PROMPTS.weeklyStoryline),
          renderPoints(shown),
          StorylineAnswer,
          'weekly_storyline',
        );
        if (a.headline.trim() && a.text.trim())
          return { headline: clip(a.headline.trim(), 200), text: clip(a.text.trim(), 2000), points: group.points };
      } catch (e) {
        if (!isAnswerError(e)) throw e;
        log(
          `weekly ${desk}: unusable storyline answer for "${group.headline}", using the first point's text (${(e as Error).message})`,
        );
      }
      return { headline: group.headline, text: group.points[0]!.text, points: group.points };
    };

    // Map, per desk. A desk that fits in one call is grouped and written together; a bigger one is grouped from the headlines of
    // all its points first (so the same development is not split between calls) and then each group is written. A provider
    // failure stops the job (nothing is saved); an answer we cannot use falls back to one storyline per point.
    const labels = new Map(points.map((p) => [p.desk, p.label]));
    const byDesk = new Map<string, DailyPoint[]>();
    if (topic) {
      for (const [key, v] of Object.entries(topic.subcategories)) labels.set(key, v.label);
      labels.set('other', 'Other');
    }
    for (const p of points) byDesk.set(p.desk, [...(byDesk.get(p.desk) ?? []), p]);

    const doDesk = async ([desk, deskPoints]: [string, DailyPoint[]]): Promise<{
      desk: string;
      storylines: Storyline[];
    }> => {
      if (deskPoints.length <= PIPELINE.weeklyPointsPerCall) {
        try {
          const a = await ask(
            loadPrompt(PROMPTS.weeklySection, { DESK: labels.get(desk)! }),
            renderPoints(deskPoints),
            SectionAnswer,
            'weekly_section',
          );
          return { desk, storylines: cleanStorylines(a, deskPoints) };
        } catch (e) {
          if (!isAnswerError(e)) throw e;
          log(`weekly desk ${desk}: unusable answer, one storyline per point (${(e as Error).message})`);
          return { desk, storylines: deskPoints.map(mechanical) };
        }
      }
      let groups: { headline: string; points: DailyPoint[] }[];
      try {
        const a = await ask(
          loadPrompt(PROMPTS.weeklyGrouping, { DESK: labels.get(desk)! }),
          renderHeadlines(deskPoints),
          GroupingAnswer,
          'weekly_grouping',
        );
        groups = cleanGroups(a, deskPoints);
      } catch (e) {
        if (!isAnswerError(e)) throw e;
        log(`weekly desk ${desk}: unusable grouping, one storyline per point (${(e as Error).message})`);
        groups = deskPoints.map((p) => ({ headline: p.headline, points: [p] }));
      }
      log(`weekly desk ${desk}: ${deskPoints.length} points in ${groups.length} groups`);
      return { desk, storylines: await mapLimited(groups, PIPELINE.weeklyConcurrency, (g) => write(desk, g)) };
    };
    // A topic weekly: one call groups all the topic's points and files each group under a subcategory; then each group is written.
    const doTopic = async (): Promise<{ desk: string; storylines: Storyline[] }[]> => {
      const keys = Object.keys(topic!.subcategories);
      let groups: { headline: string; subcategory: string; points: DailyPoint[] }[];
      try {
        const system = loadPrompt(PROMPTS.weeklyTopicGrouping, {
          TOPIC: topic!.label,
          SUBCATEGORIES: Object.entries(topic!.subcategories)
            .map(([k, v]) => `  - ${k}: ${v.about}`)
            .join('\n'),
        });
        const a = await ask(system, renderHeadlines(points), TopicGroupingAnswer, 'weekly_topic_grouping');
        groups = cleanTopicGroups(a, points, keys);
      } catch (e) {
        if (!isAnswerError(e)) throw e;
        log(`weekly ${opts.topic}: unusable grouping, one storyline per point (${(e as Error).message})`);
        groups = points.map((p) => ({ headline: p.headline, subcategory: 'other', points: [p] }));
      }
      log(`weekly ${opts.topic}: ${points.length} points in ${groups.length} groups`);
      const written = await mapLimited(groups, PIPELINE.weeklyConcurrency, (g) => write(g.subcategory, g));
      return [...keys, 'other'].flatMap((key) => {
        const storylines = written.filter((_, i) => groups[i]!.subcategory === key);
        return storylines.length ? [{ desk: key, storylines }] : [];
      });
    };
    const mapped = topic
      ? await doTopic()
      : await mapLimited([...byDesk], Math.min(3, PIPELINE.weeklyConcurrency), doDesk);

    // The facts, the order (highest severity first, then the most points) and the ids.
    const sections = mapped.map(({ desk, storylines }) => {
      const withFacts = storylines.map((l) => ({ l, facts: factsOf(l.points) }));
      withFacts.sort(
        (a, b) => (b.facts.severity ?? 0) - (a.facts.severity ?? 0) || b.l.points.length - a.l.points.length,
      );
      return { desk, items: withFacts.map((x, n) => ({ ...x, id: `${desk}.${n + 1}` })) };
    });
    const maxSeverity = (s: (typeof sections)[number]) => Math.max(0, ...s.items.map((x) => x.facts.severity ?? 0));

    // Reduce: the top of the report and the order of the sections, from the main storylines of each desk.
    const listed = new Set<string>();
    const listing = sections
      .map((s) => {
        const main = s.items.slice(0, PIPELINE.weeklyListedPerDesk);
        main.forEach((x) => listed.add(x.id));
        return `DESK ${s.desk} (${labels.get(s.desk)})\n${main.map((x) => `${x.id} · [${x.facts.severity ?? '?'}] ${x.l.headline} (${[...new Set(x.l.points.map((p) => short(p.date)))].join(', ')})`).join('\n')}`;
      })
      .join('\n\n');
    let summary = '';
    let order = [...sections]
      .sort((a, b) => maxSeverity(b) - maxSeverity(a) || b.items.length - a.items.length)
      .map((s) => s.desk);
    // The top (lib/top.ts). A topic's weekly: every listed storyline at the bar or above. The general weekly: a number scaled against the
    // weeks before, chosen by the model among the listed storylines at the bar. Most severe first, then the ones with the most points.
    const scored = sections
      .flatMap((s) => s.items)
      .map((x) => ({ id: x.id, severity: x.facts.severity ?? 0, points: x.l.points.length }))
      .sort((a, b) => b.points - a.points);
    const canBeTop = scored.filter((x) => listed.has(x.id));
    let topN: number;
    let candidates: typeof canBeTop;
    if (topic) {
      candidates = overBar(canBeTop, PIPELINE.weeklyTopicTop);
      topN = candidates.length;
    } else {
      const rule = PIPELINE.weeklyTop;
      const atBar = scored.filter((x) => x.severity >= rule.bar).length;
      const before = await atBarBefore(week.weekEnd, rule.bar, rule.weeks);
      topN = scaledCount(atBar, before, rule);
      candidates = poolFor(canBeTop, rule.bar, topN);
      log(
        `weekly top: ${topN} (${atBar} storylines at ${rule.bar} or more; the weeks before: ${before.join(', ') || 'none'})`,
      );
    }
    let top: string[] = orderTop([], candidates, topN);
    try {
      const a = await ask(
        topic
          ? loadPrompt(PROMPTS.weeklyTopicSummary, { TOPIC: topic.label })
          : loadPrompt(PROMPTS.weeklySummary, { TOP_N: String(topN) }),
        `${listing}\n\nTOP CANDIDATES: ${candidates.map((c) => c.id).join(', ')}`,
        SummaryAnswer,
        'weekly_summary',
      );
      summary = clip(a.summary.trim(), 3000);
      const asked = [...new Set(a.section_order.filter((d) => sections.some((s) => s.desk === d)))];
      order = [...asked, ...order.filter((d) => !asked.includes(d))];
      top = orderTop(a.top, candidates, topN);
      // A topic's top is every candidate less the repeats the model left out: the next most severe storylines keep it at its minimum.
      if (topic) top = fillToMin(top, candidates, canBeTop, PIPELINE.weeklyTopicTop.min);
    } catch (e) {
      if (!isAnswerError(e)) throw e;
      log(`weekly summary: unusable answer, report without it (${(e as Error).message})`);
    }

    // Citations, for the top storylines and the week in brief only (citeTop).
    const topItems = top.flatMap((id) => sections.flatMap((s) => s.items).filter((x) => x.id === id));
    const cited = await citeTop(
      topItems.map((x) => ({ id: x.id, headline: x.l.headline, severity: x.facts.severity, points: x.l.points })),
      ask,
      log,
      topic,
    );
    const claimsOf = cited.claimsOf;
    for (const x of topItems)
      if (claimsOf.has(x.id))
        x.l.text = clip(
          claimsOf
            .get(x.id)!
            .map((c) => c.text)
            .join(' '),
          2500,
        );
    const summaryClaims = cited.summaryClaims;
    if (summaryClaims) summary = clip(summaryClaims.map((c) => c.text).join(' '), 3000);

    const content = WeeklyContent.parse({
      version: 1,
      ...(opts.topic ? { topic: opts.topic } : {}),
      weekEnd: week.weekEnd,
      days,
      generatedAt: now.toISOString(),
      summary,
      ...(summaryClaims ? { summaryClaims } : {}),
      ...(cited.themes ? { themes: cited.themes } : {}),
      ...(cited.bottomLine ? { bottomLine: cited.bottomLine } : {}),
      top,
      sections: order.map((desk) => ({
        desk,
        label: labels.get(desk)!,
        storylines: sections
          .find((s) => s.desk === desk)!
          .items.map(({ id, l, facts }) => ({
            id,
            headline: l.headline,
            text: l.text,
            ...(claimsOf.has(id) ? { claims: claimsOf.get(id) } : {}),
            ...(facts.severity ? { severity: facts.severity } : {}),
            regions: facts.regions,
            sources: facts.sources,
            dates: [...new Set(l.points.map((p) => p.date))].sort(),
            points: l.points.map((p) => ({ digestId: p.digestId, pointId: p.pointId })),
          })),
      })),
      counts: {
        days: days.length,
        points: points.length,
        storylines: sections.reduce((n, s) => n + s.items.length, 0),
        sections: sections.length,
      },
    });

    const start = windowOfDate(week.dates[0]!).start;
    const end = windowOfDate(week.weekEnd).end;
    const weeklyId = await sql.begin(async (tx) => {
      const [run] = await tx<{ id: number }[]>`
        INSERT INTO runs (pipeline, window_start, window_end, models, prompt_versions, status, cost_usd, counts, finished_at)
        VALUES ('weekly', ${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, ${[MODELS.report]},
                ${[PROMPTS.weeklySection, PROMPTS.weeklyGrouping, PROMPTS.weeklyStoryline, PROMPTS.weeklySummary, PROMPTS.weeklyCited, PROMPTS.weeklyBrief, ...(opts.topic ? [PROMPTS.weeklyTopicGrouping, PROMPTS.weeklyTopicSummary, PROMPTS.weeklyTopicBrief] : [])]}, 'done', ${cost().toFixed(4)}, ${JSON.stringify(content.counts)}::jsonb, now())
        RETURNING id::int`;
      return insertWeekly(tx as unknown as typeof sql, {
        weekEnd: content.weekEnd,
        topic: opts.topic,
        runId: run!.id,
        content,
      });
    });
    log(
      `weekly ${opts.topic ? `${opts.topic} ` : ''}${content.weekEnd}: ${days.length} days, ${points.length} points, ${content.counts.storylines} storylines, ${content.counts.sections} sections, $${cost().toFixed(3)}`,
    );
    return {
      status: 'done',
      weeklyId,
      days: days.length,
      points: points.length,
      storylines: content.counts.storylines,
      costUsd: cost(),
    };
  } catch (e) {
    return { status: 'failed', error: (e as Error).message };
  } finally {
    await dropLease(LEASE_NAME, owner);
  }
}

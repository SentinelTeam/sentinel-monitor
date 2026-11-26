// The daily report: one job behind one lease. It takes every item that is 'ready', groups them by desk, has the model write
// each desk's section (map) and the top of the report (reduce), checks every link, and in ONE transaction stores the report
// in digests and marks the items 'reported'. If anything fails before that transaction, nothing is saved and the items are
// still 'ready' for the next attempt. (docs/designs/analysis-pipeline.md, "The report".)
import { z } from 'zod';
import { errorText } from '../../collect/_shared/util';
import { tagLabel } from '../../api/lib/tags';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, PIPELINE, PROMPTS, TOPIC_SCOPES } from '../config';
import { clip, loadPrompt } from '../items';
import { isAnswerError } from '../lib/llm-error';
import {
  cleanLink,
  firstLink,
  firstOutsideLink,
  isOutside,
  isReddit,
  isTwitterAddress,
  resolveLinks,
} from '../lib/links';
import { callJson } from '../lib/openrouter';
import { dropLease, takeLease } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { ReportContent, type ReportItem } from './report-schema';
import { findOriginals } from './originals';

export { cleanLink }; // moved to lib/links.ts; the tests import it from here

const LEASE_NAME = 'report';
const LEASE_SECONDS = 30 * 60;

// ── when a report is due ────────────────────────────────────────────────

// The report's day runs hourUtc → hourUtc and is named after the date it ends on (as the reading pages' days are).
export function reportWindow(now: Date, hourUtc = PIPELINE.reportHourUtc): { start: Date; end: Date; date: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  if (end > now) end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end.getTime() - 24 * 3600_000);
  return { start, end, date: end.toISOString().slice(0, 10) };
}

// The window of the report named `date`: the day that ends on that date at the report hour.
export const windowOfDate = (date: string, hourUtc = PIPELINE.reportHourUtc) =>
  reportWindow(new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), hourUtc)), hourUtc);

// True when the report for the day that last ended should be made now:
//  - no report exists for that day yet, and
//  - no item enqueued before the day's end is still waiting for stage 1 or 2 (they would miss the report and wait a whole
//    day for the next one), unless the day ended PIPELINE.reportMaxWaitMinutes ago: a backlog or a spent budget must not hold
//    the report back forever.
export async function reportDue(now = new Date()): Promise<boolean> {
  const { date, end } = reportWindow(now);
  const [done] = await sql`SELECT 1 FROM digests WHERE date = ${date}::date LIMIT 1`;
  if (done) return false;
  if (now.getTime() - end.getTime() >= PIPELINE.reportMaxWaitMinutes * 60_000) return true;
  const [inFlight] = await sql`
    SELECT 1 FROM analyzable_items WHERE state IN ('pending_1', 'pending_2') AND enqueued_at <= ${end.toISOString()}::timestamptz LIMIT 1`;
  return !inFlight;
}

// ── reading the ready items ─────────────────────────────────────────────

interface Ready extends ReportItem {
  id: number;
}

// Links a reader can click. A Reddit post's `url` is what it links to (usually an article, sometimes a relative path for a
// crosspost: "/r/x/comments/…"); its `permalink` is its own page. The link to the source is the first, the discussion the second.
const absolute = (u: string | null | undefined): string | null =>
  !u ? null : u.startsWith('/') ? `https://www.reddit.com${u}` : /^https?:\/\//.test(u) ? cleanLink(u) : null;

// `linkedUrl` is what an item points at outside its own site: for a comment, what the post it was made under links to, or else where a
// link in its own text leads; for a tweet, where the link in its text leads; for a text post, where a link in its text leads. Such an
// item stands for that link (the article is the source, the item's own page the discussion). With none, or with a link that leads
// back to Reddit (or, for a tweet, Twitter), it has nothing outside and keeps its own page.
export function itemLinks(
  kind: string,
  url: string | null,
  permalink: string | null,
  linkedUrl?: string | null,
): { url: string | null; discussionUrl: string | null } {
  if (kind === 'reddit_comment' || kind === 'tweet') {
    const own = absolute(url);
    const linked = absolute(linkedUrl);
    const outside = linked && !(kind === 'tweet' ? isTwitterAddress(linked) : isReddit(linked));
    return outside ? { url: linked, discussionUrl: own } : { url: own, discussionUrl: null };
  }
  if (kind !== 'reddit_post') return { url: absolute(url), discussionUrl: null };
  const link = absolute(url) ?? absolute(permalink);
  const own = absolute(permalink);
  // A text post (its link is its own page) that links to an article in its text stands for the article.
  const linked = absolute(linkedUrl);
  if (linked && !isReddit(linked) && (!link || isReddit(link))) return { url: linked, discussionUrl: own };
  return { url: link, discussionUrl: own && own !== link ? own : null };
}

// Without a window: every item that is 'ready'. With one (a report made for a past day): the items published in it that
// passed stage 2, whether or not an earlier report already has them.
async function readReady(limit: number, window?: { start: Date; end: Date }): Promise<(Ready & { state: string })[]> {
  const published = sql`coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at, fc.published_at)`;
  const rows = await sql<
    (Omit<Ready, 'publishedAt' | 'url' | 'discussionUrl'> & {
      published_at: string;
      url: string | null;
      permalink: string | null;
      thread_url: string | null;
      text_body: string | null;
      state: string;
    })[]
  >`
    SELECT * FROM (
      SELECT q.id::int AS id, q.kind, q.state, q.summary, q.importance, q.reason_2 AS reason, q.scopes,
             CASE q.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name
                         WHEN 'reddit_comment' THEN 'r/' || cs.name WHEN 'chan_post' THEN '4chan/' || ch.board
                         WHEN 'forum_comment' THEN fp.origin ELSE '@' || t.author END AS source,
             -- a 4chan post, first or reply, is titled by its thread's subject: the thread is what a reader opens; a forum comment, by its post's title
             CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
                         WHEN 'chan_post' THEN ch.thread_subject WHEN 'forum_comment' THEN fp.title END AS title,
             coalesce(n.url, p.url, c.url, t.url, ch.url, fc.url) AS url, p.permalink, cp.url AS thread_url, CASE q.kind WHEN 'tweet' THEN t.body WHEN 'reddit_comment' THEN c.body WHEN 'reddit_post' THEN p.body END AS text_body,
             coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at, fc.published_at)::text AS published_at
      FROM analyzable_items q
      LEFT JOIN news_articles n ON n.id = q.news_article_id
      LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
      LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
        LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
      LEFT JOIN tweets t ON t.id = q.tweet_id
      LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
      LEFT JOIN forum_comments fc ON fc.id = q.forum_comment_id LEFT JOIN news_articles fp ON fp.id = fc.post_id
      WHERE ${window ? sql`q.state IN ('ready', 'reported') AND ${published} >= ${window.start.toISOString()}::timestamptz AND ${published} < ${window.end.toISOString()}::timestamptz` : sql`q.state = 'ready'`}) ready
    ORDER BY importance DESC, published_at DESC
    LIMIT ${limit}`;
  // An item with no link outside Reddit and Twitter of its own links to where a link in its text leads: a tweet's, or the text of a Reddit
  // comment (under a post that links nowhere) or post (a text post). The report must never fail for want of the network: a link that
  // could not be followed leaves the item linking to itself.
  const textLink = (r: (typeof rows)[number]): string | null => {
    if (r.kind === 'tweet') return firstLink(r.text_body);
    if (r.kind === 'reddit_comment') return isOutside(r.thread_url) ? null : firstOutsideLink(r.text_body);
    if (r.kind === 'reddit_post') return isOutside(r.url) ? null : firstOutsideLink(r.text_body);
    return null;
  };
  const inText = new Map(rows.map((r) => [r.id, textLink(r)] as const));
  let followed = new Map<string, string | null>();
  try {
    followed = await resolveLinks([...inText.values()].filter((l): l is string => !!l));
  } catch (e) {
    console.warn(`links not followed: ${errorText(e)}`);
  }
  const linkedOf = (r: (typeof rows)[number]): string | null | undefined =>
    r.kind === 'reddit_comment' && isOutside(r.thread_url) ? r.thread_url : followed.get(inText.get(r.id) ?? '');
  return rows.map((row) => {
    const { published_at, url, permalink, thread_url: _thread, text_body: _text, ...r } = row;
    return {
      ...r,
      ...itemLinks(r.kind, url, permalink, linkedOf(row)),
      publishedAt: new Date(published_at).toISOString(),
      summary: r.summary ?? '',
      reason: r.reason ?? undefined,
    };
  });
}

// Each item sits in one desk: the biggest of its scopes today (ties: alphabetical), or "other" when it has none.
export function assignDesks(items: { id: number; scopes: string[] }[]): Map<string, number[]> {
  const size = new Map<string, number>();
  for (const i of items) for (const s of i.scopes) size.set(s, (size.get(s) ?? 0) + 1);
  const desks = new Map<string, number[]>();
  for (const i of items) {
    const desk = [...i.scopes].sort((a, b) => size.get(b)! - size.get(a)! || a.localeCompare(b))[0] ?? 'other';
    desks.set(desk, [...(desks.get(desk) ?? []), i.id]);
  }
  return desks;
}

const deskAbout = (desk: string) =>
  TOPIC_SCOPES[desk] ??
  (desk.startsWith('country:')
    ? `developments that are materially about ${tagLabel(desk)}`
    : 'items that fit none of the other desks');
const deskLabel = (desk: string) => (desk === 'other' ? 'Other' : tagLabel(desk));

// ── the model's two steps ───────────────────────────────────────────────

const SectionAnswer = z.strictObject({
  points: z.array(z.strictObject({ headline: z.string(), text: z.string(), items: z.array(z.string()) })),
});
const SummaryAnswer = z.strictObject({
  summary: z.string(),
  section_order: z.array(z.string()),
  top: z.array(z.string()),
});

interface Point {
  headline: string;
  text: string;
  items: number[];
}

const day = (iso: string) => iso.slice(0, 10);

function renderItems(items: Ready[]): string {
  return items
    .map((i) =>
      [
        `[i${i.id}] ${i.source} · ${day(i.publishedAt)} · importance ${i.importance}`,
        i.title ? `TITLE: ${clip(i.title, 200)}` : '',
        `SUMMARY: ${i.summary}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

// An item the model left out, or a whole chunk it could not answer: one point per item, with the item's own summary.
const mechanical = (i: Ready): Point => ({ headline: clip(i.title ?? i.summary, 90), text: i.summary, items: [i.id] });

// Keep only what refers to items we sent, each item once; whatever the model left out is added as its own point.
export function cleanPoints(answer: z.infer<typeof SectionAnswer>, chunk: Ready[]): Point[] {
  const byRef = new Map(chunk.map((i) => [`i${i.id}`, i]));
  const used = new Set<number>();
  const points: Point[] = [];
  for (const p of answer.points) {
    const items = [...new Set(p.items)].flatMap((ref) =>
      byRef.has(ref) && !used.has(byRef.get(ref)!.id) ? [byRef.get(ref)!.id] : [],
    );
    if (!items.length || !p.headline.trim() || !p.text.trim()) continue;
    items.forEach((id) => used.add(id));
    points.push({ headline: clip(p.headline.trim(), 200), text: clip(p.text.trim(), 1500), items });
  }
  for (const i of chunk) if (!used.has(i.id)) points.push(mechanical(i));
  return points;
}

// ── the job ─────────────────────────────────────────────────────────────

export type ReportOutcome =
  | { status: 'done'; digestId: number; items: number; points: number; costUsd: number }
  | { status: 'nothing' } // no ready items
  | { status: 'busy' } // another worker holds the report lease
  | { status: 'over-budget' }
  | { status: 'failed'; error: string };

// `window`: make the report of a past day from the items published in it (see readReady) instead of from what is ready now.
// The report is stored as one more row for that date; the reading API shows the newest.
export async function reportOnce(
  owner: string,
  opts: {
    now?: Date;
    dailyCapUsd?: number;
    window?: { start: Date; end: Date; date: string };
    log?: (m: string) => void;
  } = {},
): Promise<ReportOutcome> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date();
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget' };
  if (!(await takeLease(LEASE_NAME, owner, LEASE_SECONDS))) return { status: 'busy' };
  try {
    const items = await readReady(PIPELINE.reportMaxItems, opts.window);
    if (!items.length) return { status: 'nothing' };
    const byId = new Map(items.map((i) => [i.id, i]));
    const stateOf = new Map(items.map((i) => [i.id, i.state]));
    let cost = 0;
    const onUsage = (model: string) => {
      const record = recordSpend('report', model);
      return async (u: Parameters<typeof record>[0]) => {
        cost += u.costUsd;
        await record(u);
      };
    };

    // Map: one section per desk, in chunks. A provider failure stops the whole job (nothing is saved);
    // an answer we cannot use for a chunk falls back to one point per item.
    const sections: { desk: string; points: Point[] }[] = [];
    for (const [desk, ids] of assignDesks(items)) {
      const system = loadPrompt(PROMPTS.reportSection, { DESK: deskLabel(desk), DESK_ABOUT: deskAbout(desk) });
      const points: Point[] = [];
      for (let from = 0; from < ids.length; from += PIPELINE.reportItemsPerCall) {
        const chunk = ids.slice(from, from + PIPELINE.reportItemsPerCall).map((id) => byId.get(id)!);
        try {
          const answer = await callJson({
            model: MODELS.report,
            effort: EFFORT.report,
            system,
            user: renderItems(chunk),
            schema: SectionAnswer,
            schemaName: 'report_section',
            onUsage: onUsage(MODELS.report),
          });
          points.push(...cleanPoints(answer, chunk));
        } catch (e) {
          if (!isAnswerError(e)) throw e;
          log(`desk ${desk}: unusable answer, one point per item (${(e as Error).message})`);
          points.push(...chunk.map(mechanical));
        }
      }
      sections.push({ desk, points });
    }

    // Point ids: "<desk>.<n>", numbered across the desk's chunks.
    const pointId = (desk: string, n: number) => `${desk}.${n + 1}`;
    const known = new Map(sections.map((s) => [s.desk, s.points.length]));

    // Reduce: the top of the report and the order of the sections.
    let summary = '';
    let order = sections.map((s) => s.desk).sort((a, b) => known.get(b)! - known.get(a)!);
    let top: string[] = sections.flatMap((s) => s.points.slice(0, 1).map((_, n) => pointId(s.desk, n))).slice(0, 3);
    const validPoint = (id: string) => sections.some((s) => s.points.some((_, n) => pointId(s.desk, n) === id));
    try {
      const listing = sections
        .map(
          (s) =>
            `DESK ${s.desk} (${deskLabel(s.desk)})\n${s.points.map((p, n) => `${pointId(s.desk, n)} · ${p.headline}`).join('\n')}`,
        )
        .join('\n\n');
      const answer = await callJson({
        model: MODELS.report,
        effort: EFFORT.report,
        system: loadPrompt(PROMPTS.reportSummary),
        user: listing,
        schema: SummaryAnswer,
        schemaName: 'report_summary',
        onUsage: onUsage(MODELS.report),
      });
      summary = clip(answer.summary.trim(), 2000);
      const asked = [...new Set(answer.section_order.filter((d) => known.has(d)))];
      order = [...asked, ...order.filter((d) => !asked.includes(d))];
      const topAsked = [...new Set(answer.top.filter(validPoint))].slice(0, 6);
      if (topAsked.length) top = topAsked;
    } catch (e) {
      if (!isAnswerError(e)) throw e;
      log(`summary: unusable answer, report without it (${(e as Error).message})`);
    }

    // Build the report and check it before anything is written.
    const window = opts.window ?? reportWindow(now);
    const used = new Set(sections.flatMap((s) => s.points.flatMap((p) => p.items)));
    const built = ReportContent.parse({
      version: 1,
      date: window.date,
      window: { start: window.start.toISOString(), end: window.end.toISOString() },
      generatedAt: now.toISOString(),
      summary,
      top,
      sections: order.map((desk) => ({
        desk,
        label: deskLabel(desk),
        points: sections
          .find((s) => s.desk === desk)!
          .points.map((p, n) => ({
            id: pointId(desk, n),
            headline: p.headline,
            text: p.text,
            items: p.items.map(String),
          })),
      })),
      items: Object.fromEntries(
        [...used].map((id) => {
          const { id: _id, state: _state, ...item } = byId.get(id)! as Ready & { state: string };
          return [String(id), item];
        }),
      ),
      counts: {
        items: used.size,
        points: sections.reduce((n, s) => n + s.points.length, 0),
        sections: sections.length,
      },
    });

    // The top sources that name an article but link to none get it found, when Brave is set up. Never a reason for the report to fail.
    let content = built;
    try {
      if (!(await overBudget(opts.dailyCapUsd))) {
        const o = await findOriginals(built, { log });
        content = o.content;
        cost += o.costUsd;
        if (o.searched > 0)
          log(`originals: ${o.searched} searched, ${o.found} items now link to an article found by search`);
      }
    } catch (e) {
      log(`originals: skipped (${(e as Error).message})`);
    }

    // One transaction: the run, the report, the items.
    const digestId = await sql.begin(async (tx) => {
      const [run] = await tx<{ id: number }[]>`
        INSERT INTO runs (pipeline, window_start, window_end, models, prompt_versions, status, cost_usd, counts, finished_at)
        VALUES ('report', ${window.start.toISOString()}::timestamptz, ${window.end.toISOString()}::timestamptz, ${[MODELS.report]},
                ${[PROMPTS.reportSection, PROMPTS.reportSummary]}, 'done', ${cost.toFixed(4)}, ${JSON.stringify(content.counts)}::jsonb, now())
        RETURNING id::int`;
      const [digest] = await tx<{ id: number }[]>`
        INSERT INTO digests (date, run_id, content) VALUES (${content.date}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb) RETURNING id::int`;
      // Only items that were 'ready' move on; one already in an earlier report (a report made for a past day) keeps its report_id.
      const toMark = [...used].filter((id) => stateOf.get(id) === 'ready');
      const marked = await tx`
        UPDATE analyzable_items SET state = 'reported', report_id = ${digest!.id}, updated_at = now()
        WHERE id = ANY(${toMark}::bigint[]) AND state = 'ready' RETURNING id`;
      if (marked.length !== toMark.length)
        throw new Error(`report: ${toMark.length} ready items in the report but ${marked.length} could be marked`);
      return digest!.id;
    });
    log(
      `report ${content.date}: ${used.size} items, ${content.counts.points} points, ${content.counts.sections} sections, $${cost.toFixed(3)}`,
    );
    return { status: 'done', digestId, items: used.size, points: content.counts.points, costUsd: cost };
  } catch (e) {
    return { status: 'failed', error: (e as Error).message };
  } finally {
    await dropLease(LEASE_NAME, owner);
  }
}

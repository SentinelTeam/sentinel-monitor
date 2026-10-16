// The reading API: reports and story pages, as JSON. Read-only, except the settings routes under /twitter (api/twitter.ts).
//   GET /health
//   GET /reports/daily?date=2026-10-05&tag=ai&weak=1     date: the day the period ends (default: latest with data)
//   GET /reports/weekly?date=2026-10-05&tag=ai&weak=1    tag: a tag id; weak=1 adds single-source stories
//   GET /stories/60
//   GET /digests                  the daily reports of items, newest first (one per date)
//   GET /digests/2026-10-09       one report; /digests/latest is the newest
//   GET /weekly-digests           the weekly reports (made from the daily ones), newest first (one per week)
//   GET /weekly-digests/2026-10-09   the week whose last daily report is that date; /weekly-digests/latest is the newest
//   both take ?topic=ai for the weekly about a topic; without it, only the general weekly
//   GET /items?kind=&source=&q=&list=&since=&before=&limit=   the items we store, of every source, newest first (see ItemsQuery below)
//   /twitter/...                  the accounts and lists we follow: read freely, change with the write token (see api/twitter.ts)
// Every response is checked against api/contract.ts before it's sent.
import express, { type ErrorRequestHandler, type Response } from 'express';
import { z } from 'zod';
import { BrowseItemList, Digest, DigestList, ItemKind, Period, Report, StoryDetail, WeeklyDigest, WeeklyDigestList } from './contract';
import { noDigests, type DigestStore } from './digests';
import { buildReport, storyDetail, windowFor } from './reports';
import { WEEKLY_TOPICS } from '../analyze/config';
import { listNameOf } from '../collect/twitter/rules';
import { noWeeklyDigests, type WeeklyDigestStore } from './weekly-digests';
import type { Source } from './source';
import { noTwitter, type TwitterStore } from './twitter-accounts';
import { noAsks, type AskStore } from './twitter-asks';
import { noItems, type ItemStore } from './items';
import { twitterRouter } from './twitter';

const BROWSE_MAX_DAYS = 30; // how far back a browse may start: the tables are large, and older items are not what one browses
const ItemsQuery = z.object({
  kind: z.string().optional(), // one or more of the item kinds, separated by commas; missing: all of them
  source: z.string().trim().max(100).optional(),
  q: z.string().trim().min(2).max(200).optional(),
  list: z.string().optional(), // tweets only
  since: z.coerce.date().optional(), // default: the last 24 hours
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const ReportQuery = z.object({
  date: z.iso.date().optional(),
  tag: z.string().min(1).optional(),
  weak: z.enum(['0', '1', 'true', 'false']).optional(),
});

export function createApp(
  source: Source,
  digests: DigestStore = noDigests,
  weekly: WeeklyDigestStore = noWeeklyDigests,
  twitter: TwitterStore = noTwitter,
  writeToken?: string, // API_WRITE_TOKEN: what a request needs to change settings
  asks: AskStore = noAsks,
  items: ItemStore = noItems,
) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ ok: true, source: source.name });
  });

  app.get('/reports/:period', async (req, res) => {
    const period = Period.safeParse(req.params.period);
    if (!period.success) return badRequest(res, `unknown period "${req.params.period}": use daily or weekly`);
    const query = ReportQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    const { date, tag, weak } = query.data;
    const w = windowFor(period.data, date ?? (await source.latestDate()));
    const report = await buildReport(source, w, tag ?? null, weak === '1' || weak === 'true');
    res.json(Report.parse(report));
  });

  app.get('/stories/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return badRequest(res, `bad story id "${req.params.id}"`);
    const found = await source.story(id);
    if (!found) return void res.status(404).json({ error: `no story ${id}` });
    res.json(StoryDetail.parse(storyDetail(found.story, found.items)));
  });

  app.get('/digests', async (_req, res) => {
    res.json(DigestList.parse({ digests: await digests.list() }));
  });

  app.get('/digests/:date', async (req, res) => {
    const date = req.params.date;
    if (date !== 'latest' && !z.iso.date().safeParse(date).success) return badRequest(res, `bad date "${date}": use YYYY-MM-DD or latest`);
    const found = await digests.get(date);
    if (!found) return void res.status(404).json({ error: date === 'latest' ? 'no digest yet' : `no digest for ${date}` });
    res.json(Digest.parse(found));
  });

  // ?topic=ai asks for the weeklies about a topic; without it only the general weekly is returned, never a topic one.
  const topicOf = (q: unknown): string | undefined | 'bad' => {
    const t = typeof q === 'string' ? q : undefined;
    return t === undefined ? undefined : t in WEEKLY_TOPICS ? t : 'bad';
  };

  app.get('/weekly-digests', async (req, res) => {
    const topic = topicOf(req.query.topic);
    if (topic === 'bad') return badRequest(res, `unknown topic "${String(req.query.topic)}"`);
    res.json(WeeklyDigestList.parse({ digests: await weekly.list(topic) }));
  });

  app.get('/weekly-digests/:date', async (req, res) => {
    const date = req.params.date;
    if (date !== 'latest' && !z.iso.date().safeParse(date).success) return badRequest(res, `bad date "${date}": use YYYY-MM-DD or latest`);
    const topic = topicOf(req.query.topic);
    if (topic === 'bad') return badRequest(res, `unknown topic "${String(req.query.topic)}"`);
    const found = await weekly.get(date, topic);
    if (!found) return void res.status(404).json({ error: date === 'latest' ? 'no weekly digest yet' : `no weekly digest for the week ending ${date}` });
    res.json(WeeklyDigest.parse(found));
  });

  app.get('/items', async (req, res) => {
    const query = ItemsQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    const { kind, source, q, list, before, limit } = query.data;
    const kinds = kind === undefined || kind === '' ? ItemKind.options : kind.split(',').map((k) => ItemKind.safeParse(k.trim()));
    if (kinds.some((k) => typeof k !== 'string' && !k.success)) return badRequest(res, `unknown kind "${kind}": use ${ItemKind.options.join(', ')}`);
    let wanted = kinds.map((k) => (typeof k === 'string' ? k : k.data!));
    if (list !== undefined) {
      if (listNameOf(list) !== list) return badRequest(res, `"${list}" is not a list name: lowercase letters, digits, dashes and underscores`);
      if (!wanted.every((k) => k === 'tweet') && kind !== undefined && kind !== '') return badRequest(res, 'a list holds Twitter accounts: use kind=tweet with it');
      wanted = ['tweet'];
    }
    const since = query.data.since ?? new Date(Date.now() - 86_400_000);
    if (since.getTime() < Date.now() - BROWSE_MAX_DAYS * 86_400_000) return badRequest(res, `since is more than ${BROWSE_MAX_DAYS} days back`);
    try {
      const found = await items.items({ kinds: [...new Set(wanted)], source: source || undefined, list, q, since, before, limit });
      res.json(BrowseItemList.parse({ items: found }));
    } catch (err) {
      if ((err as { code?: string }).code === '57014') return badRequest(res, 'that search takes too long: shorten the period, or name a source or a kind');
      throw err;
    }
  });

  app.use('/twitter', twitterRouter(twitter, writeToken, asks));

  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // A response that breaks the contract (or any other failure) is a server bug: say so plainly.
  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    console.error(`${req.method} ${req.originalUrl} failed:`, err);
    const detail = err instanceof z.ZodError ? `response does not match the contract: ${z.prettifyError(err)}` : String(err);
    res.status(500).json({ error: detail });
  };
  app.use(onError);

  return app;
}

function badRequest(res: Response, error: string): void {
  res.status(400).json({ error });
}

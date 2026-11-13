// The reading API: reports and story pages, as JSON. Read-only, except the settings and asks under /twitter (api/twitter.ts).
// Every route needs a person signed in (a session cookie, forwarded by the pages' server), except these two, which are open:
//   GET /health
//   /api/auth/...                 Better Auth: sign in with Google, the callback, sign out (api/auth/auth.ts)
//   GET /me                       who the cookie is: { email, name, role, admin }
//   /users...                     the Users screen: roles and bans (administrators only: see api/users.ts)
//   GET /reports/daily?date=2026-10-05&tag=ai&weak=1     date: the day the period ends (default: latest with data)
//   GET /reports/weekly?date=2026-10-05&tag=ai&weak=1    tag: a tag id; weak=1 adds single-source stories
//   GET /stories/60
//   GET /digests                  the daily reports of items, newest first (one per date)
//   GET /digests/2026-10-09       one report; /digests/latest is the newest
//   GET /weekly-digests           the weekly reports (made from the daily ones), newest first (one per week)
//   GET /weekly-digests/2026-10-09   the week whose last daily report is that date; /weekly-digests/latest is the newest
//   both take ?topic=ai for the weekly about a topic; without it, only the general weekly
//   GET /items?kind=&source=&q=&list=&since=&before=&limit=   the items we store, of every source, newest first (see ItemsQuery below)
//   GET /map?days=7               the countries the analysis found items about, with how severe each is (api/map-level.ts)
//   GET /map/IRN?days=7&place=    the top items about one country, and the places they name; place=<kind>:<name> keeps the items of that place
//   GET /possibly-new-chan?days=7&board=&limit=   the first posts of 4chan threads that nothing earlier resembles, unrated; analysts and above
//   GET /country-leads?date=2026-10-24   what people in a country talk about that the daily report does not have yet, grouped by country (api/country-leads.ts); analysts and above
//   GET /possibly-new?days=7&kind=&source=&limit=   the kept items that nothing earlier resembles, each with its closest earlier item (api/possibly-new.ts); open to anyone
//   /twitter/...                  the accounts and lists we follow, and the asks (see api/twitter.ts); the changes are for administrators
// Every response is checked against api/contract.ts before it's sent.
import { fromNodeHeaders } from 'better-auth/node';
import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { authorize, originAllowed, refusal, type Authenticate, type Me } from './auth/access';
import {
  AnalysisSettings,
  AnalysisUsage,
  BrowseItemList,
  Digest,
  DigestList,
  ItemKind,
  MapCountryResponse,
  MapResponse,
  MeResponse,
  ModelHosts,
  ModelList,
  Period,
  ChanNewResponse,
  CountryLeadsResponse,
  PossiblyNewResponse,
  Report,
  StoryDetail,
  WeeklyDigest,
  WeeklyDigestList,
} from './contract';
import { noDigests, type DigestStore } from './digests';
import { buildReport, storyDetail, windowFor } from './reports';
import { WEEKLY_TOPICS } from '../analyze/config';
import { listNameOf } from '../collect/twitter/rules';
import { noWeeklyDigests, type WeeklyDigestStore } from './weekly-digests';
import type { Source } from './source';
import { noTwitter, type TwitterStore } from './twitter-accounts';
import { noAsks, type AskStore } from './twitter-asks';
import { lookupsRouter, noLookups, type LookupStore } from './lookups';
import { noResearch, researchRouter, type ResearchStore } from './research';
import { noItems, type ItemStore } from './items';
import { noMap, type MapStore } from './map';
import { CRITICAL_SOURCES, recentDays } from './map-level';
import { PLACE_KEY } from './map-place';
import { noCountryLeads, type CountryLeadsStore } from './country-leads';
import { CHAN_NEW, noNovelty, POSSIBLY_NEW, type NoveltyStore } from './possibly-new';
import { tagLabel } from './tags';
import { twitterRouter } from './twitter';
import { openRouterHosts, type HostStore } from './model-hosts';
import { modelSettingsRouter, noSettings, type SettingsStore } from './model-settings';
import { openRouterModels, type ModelStore } from './models';
import { analysisSettings, noSpend, type SpendStore } from './analysis-settings';
import { analysisUsage, noUsage, type UsageStore } from './analysis-usage';
import { noUsers, usersRouter, type UserStore } from './users';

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

const MAP_MAX_DAYS = 30;
const PossiblyNewQuery = z.object({
  days: z.coerce.number().int().min(1).max(MAP_MAX_DAYS).default(7),
  kind: z.string().optional(), // as /items: one or more kinds separated by commas
  source: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const ChanNewQuery = z.object({
  days: z.coerce.number().int().min(1).max(MAP_MAX_DAYS).default(7),
  board: z.string().trim().max(20).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const MapQuery = z.object({ days: z.coerce.number().int().min(1).max(MAP_MAX_DAYS).default(7) });
const CountryCode = z.string().regex(/^[A-Z]{3}$/);
const CountryQuery = MapQuery.extend({ place: z.string().regex(PLACE_KEY).optional() });

const ReportQuery = z.object({
  date: z.iso.date().optional(),
  tag: z.string().min(1).optional(),
  weak: z.enum(['0', '1', 'true', 'false']).optional(),
});

export interface AppOptions {
  // Who is asking, from the cookie of a request. Required, so that no server is made without saying how it knows its people:
  // main.ts passes Better Auth's, tests and a developer's machine pass `everyone`.
  authenticate: Authenticate;
  authRoutes?: RequestHandler; // Better Auth's handler for /api/auth/...; absent when the login is off
  // The origins a browser may make changes from (BETTER_AUTH_URL). An empty list: no change from a browser. Left out: no check (a developer's
  // machine with the login off, and tests).
  allowedOrigins?: string[];
  digests?: DigestStore;
  weekly?: WeeklyDigestStore;
  twitter?: TwitterStore;
  asks?: AskStore;
  lookups?: LookupStore; // Ask's event lookups (api/lookups.ts)
  research?: ResearchStore; // Ask's research runs (api/research.ts)
  items?: ItemStore;
  map?: MapStore; // the map: countries over the last days
  novelty?: NoveltyStore; // possibly new: the kept items that nothing earlier resembles
  countryLeads?: CountryLeadsStore; // countries: what people in a country talk about that the report does not have yet
  usage?: UsageStore; // what each kind of item costs and yields, on Settings → Analysis
  settings?: SettingsStore; // the models chosen on Settings → Analysis
  hosts?: HostStore; // the hosts of a model, for its pin
  models?: ModelStore; // the models a setting could use, on Settings → Analysis
  spend?: SpendStore; // the cost of each stage, on Settings → Analysis
  users?: UserStore; // the Users screen: who has which role (administrators only)
}

export function createApp(source: Source, options: AppOptions) {
  const { authenticate, authRoutes, allowedOrigins } = options;
  const digests = options.digests ?? noDigests;
  const weekly = options.weekly ?? noWeeklyDigests;
  const twitter = options.twitter ?? noTwitter;
  const asks = options.asks ?? noAsks;
  const lookups = options.lookups ?? noLookups;
  const research = options.research ?? noResearch;
  const items = options.items ?? noItems;
  const map = options.map ?? noMap;
  const novelty = options.novelty ?? noNovelty;
  const users = options.users ?? noUsers;
  const spend = options.spend ?? noSpend;
  const models = options.models ?? openRouterModels;
  const settings = options.settings ?? noSettings;
  const usage = options.usage ?? noUsage;
  const hostsOf = options.hosts ?? openRouterHosts;
  const app = express();
  app.disable('x-powered-by');

  // Open on purpose: the health check, and Better Auth's own routes. Better Auth reads the request body itself, so its handler must
  // come before any body parser (the one of the twitter router is inside it).
  app.get('/health', (_req, res) => {
    res.json({ ok: true, source: source.name });
  });
  // The lock on changes made from a browser (see below) covers these routes too: Better Auth has its own check of the origin, but this one does
  // not depend on it. The Google callback is a GET, so it is not touched.
  const notOurs = (req: express.Request) =>
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    !!allowedOrigins &&
    !originAllowed(req.get('origin'), allowedOrigins);
  if (authRoutes) {
    app.all(
      '/api/auth/*splat',
      (req, res, next) =>
        notOurs(req) ? void res.status(403).json({ error: 'this request does not come from our site' }) : next(),
      authRoutes,
    );
  }

  // Everything after this needs a person, and the person has to be allowed to do what they ask (api/auth/access.ts).
  app.use(async (req, res, next) => {
    try {
      const me = await authenticate(fromNodeHeaders(req.headers));
      const verdict = authorize(me, req.method, req.path);
      if (verdict === 401) return void res.status(401).json({ error: 'sign in first' });
      if (verdict === 403) return void res.status(403).json({ error: refusal(req.method, req.path) });
      if (notOurs(req)) return void res.status(403).json({ error: 'this request does not come from our site' });
      res.locals.me = me; // null for a stranger reading what openToAnyone allows
      next();
    } catch (err) {
      next(err);
    }
  });

  app.get('/me', (_req, res) => {
    const me = res.locals.me as Me | null;
    if (!me) return void res.status(401).json({ error: 'sign in first' });
    res.json(MeResponse.parse({ ...me, admin: me.role === 'admin' }));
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
    if (date !== 'latest' && !z.iso.date().safeParse(date).success)
      return badRequest(res, `bad date "${date}": use YYYY-MM-DD or latest`);
    const found = await digests.get(date);
    if (!found)
      return void res.status(404).json({ error: date === 'latest' ? 'no digest yet' : `no digest for ${date}` });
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
    if (date !== 'latest' && !z.iso.date().safeParse(date).success)
      return badRequest(res, `bad date "${date}": use YYYY-MM-DD or latest`);
    const topic = topicOf(req.query.topic);
    if (topic === 'bad') return badRequest(res, `unknown topic "${String(req.query.topic)}"`);
    const found = await weekly.get(date, topic);
    if (!found)
      return void res
        .status(404)
        .json({ error: date === 'latest' ? 'no weekly digest yet' : `no weekly digest for the week ending ${date}` });
    res.json(WeeklyDigest.parse(found));
  });

  app.get('/map', async (req, res) => {
    const query = MapQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    res.json(
      MapResponse.parse({
        days: query.data.days,
        criticalSources: CRITICAL_SOURCES,
        criticalDays: recentDays(query.data.days),
        countries: await map.countries(query.data.days),
      }),
    );
  });

  app.get('/map/:code', async (req, res) => {
    const code = CountryCode.safeParse(req.params.code);
    if (!code.success)
      return badRequest(res, `bad country code "${req.params.code}": use three capital letters, like IRN`);
    const query = CountryQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    const { days, place } = query.data;
    const [found, places] = await Promise.all([
      map.items(code.data, days, 20, place ?? null),
      map.places(code.data, days, 30),
    ]);
    res.json(
      MapCountryResponse.parse({
        days,
        country: code.data,
        name: tagLabel(`country:${code.data}`),
        place: place ?? null,
        places,
        items: found,
      }),
    );
  });

  app.get('/items', async (req, res) => {
    const query = ItemsQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    const { kind, source, q, list, before, limit } = query.data;
    const kinds =
      kind === undefined || kind === '' ? ItemKind.options : kind.split(',').map((k) => ItemKind.safeParse(k.trim()));
    if (kinds.some((k) => typeof k !== 'string' && !k.success))
      return badRequest(res, `unknown kind "${kind}": use ${ItemKind.options.join(', ')}`);
    let wanted = kinds.map((k) => (typeof k === 'string' ? k : k.data!));
    if (list !== undefined) {
      if (listNameOf(list) !== list)
        return badRequest(res, `"${list}" is not a list name: lowercase letters, digits, dashes and underscores`);
      if (!wanted.every((k) => k === 'tweet') && kind !== undefined && kind !== '')
        return badRequest(res, 'a list holds Twitter accounts: use kind=tweet with it');
      wanted = ['tweet'];
    }
    const since = query.data.since ?? new Date(Date.now() - 86_400_000);
    if (since.getTime() < Date.now() - BROWSE_MAX_DAYS * 86_400_000)
      return badRequest(res, `since is more than ${BROWSE_MAX_DAYS} days back`);
    try {
      const found = await items.items({
        kinds: [...new Set(wanted)],
        source: source || undefined,
        list,
        q,
        since,
        before,
        limit,
      });
      res.json(BrowseItemList.parse({ items: found }));
    } catch (err) {
      if ((err as { code?: string }).code === '57014')
        return badRequest(res, 'that search takes too long: shorten the period, or name a source or a kind');
      throw err;
    }
  });

  app.get('/country-leads', async (req, res) => {
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return badRequest(res, 'date must be YYYY-MM-DD');
    res.json(CountryLeadsResponse.parse(await (options.countryLeads ?? noCountryLeads).day(date)));
  });

  app.get('/possibly-new', async (req, res) => {
    const query = PossiblyNewQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    const { days, kind, source, limit } = query.data;
    let kinds: string[] | undefined;
    if (kind !== undefined && kind !== '') {
      const parsed = kind.split(',').map((k) => ItemKind.safeParse(k.trim()));
      if (parsed.some((k) => !k.success))
        return badRequest(res, `unknown kind "${kind}": use ${ItemKind.options.join(', ')}`);
      kinds = parsed.map((k) => k.data!);
    }
    const found = await novelty.list({ days, kinds, source: source || undefined, limit });
    res.json(PossiblyNewResponse.parse({ days, ...POSSIBLY_NEW, items: found }));
  });

  // The first posts of 4chan threads nothing earlier resembles, no model having judged them. Analysts and above (api/auth/access.ts): the text is 4chan's own.
  app.get('/possibly-new-chan', async (req, res) => {
    const query = ChanNewQuery.safeParse(req.query);
    if (!query.success) return badRequest(res, z.prettifyError(query.error));
    const { days, board, limit } = query.data;
    const found = await novelty.listChan({ days, board: board || undefined, limit });
    res.json(ChanNewResponse.parse({ days, ...CHAN_NEW, items: found }));
  });

  app.use('/twitter', twitterRouter(twitter, asks));
  app.use('/lookups', lookupsRouter(lookups));
  app.use('/research', researchRouter(research));
  app.use('/users', usersRouter(users));
  app.get('/models/hosts', async (req, res) => {
    const model = typeof req.query.model === 'string' ? req.query.model : '';
    if (!(await models()).some((m) => m.id === model)) return badRequest(res, `unknown model "${model}"`);
    res.json(ModelHosts.parse(await hostsOf(model)));
  });
  app.get('/models', async (_req, res) => {
    res.json(ModelList.parse({ models: await models() }));
  });
  app.use('/analysis-settings', modelSettingsRouter(settings, models, hostsOf));
  app.get('/analysis-settings/usage', async (_req, res) => {
    const [counted, spent] = await Promise.all([usage(), spend()]);
    res.json(AnalysisUsage.parse(analysisUsage(counted.rows, spent, counted.at)));
  });
  app.get('/analysis-settings', async (_req, res) => {
    res.json(AnalysisSettings.parse(analysisSettings(await spend(), await settings.all())));
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // A response that breaks the contract (or any other failure) is a server bug: say so plainly.
  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    console.error(`${req.method} ${req.originalUrl} failed:`, err);
    const detail =
      err instanceof z.ZodError ? `response does not match the contract: ${z.prettifyError(err)}` : String(err);
    res.status(500).json({ error: detail });
  };
  app.use(onError);

  return app;
}

function badRequest(res: Response, error: string): void {
  res.status(400).json({ error });
}

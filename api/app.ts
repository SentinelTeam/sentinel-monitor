// The reading API: what the pages show, as JSON. The pages never read the database: they ask here.
// This file builds the app: the login's own routes, the gate every other request passes, one router per feature, and the errors.
//   - Who may call what is decided in one place (api/auth/access.ts), before a request reaches its route.
//   - Each feature is a folder: routes.ts (the addresses), controller.ts (what each address does), store.ts (where the data comes from),
//     schemas.ts (the shapes it answers with).
//   - Every response is checked against its schema before it's sent.
// See api/README.md for the map of features.
import { fromNodeHeaders } from 'better-auth/node';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { z } from 'zod';
import { analysisSettingsRouter } from './analysis-settings/routes';
import { noSpend, type SpendStore } from './analysis-settings/settings';
import { noSettings, type SettingsStore } from './analysis-settings/store';
import { noUsage, type UsageStore } from './analysis-settings/usage';
import { authorize, originAllowed, refusal, type Authenticate } from './auth/access';
import { meRouter } from './auth/routes';
import { countryLeadsRouter } from './country-leads/routes';
import { noCountryLeads, type CountryLeadsStore } from './country-leads/store';
import { forecastQuestionsRouter } from './forecast-questions/routes';
import { noForecastQuestions, type ForecastQuestionsStore } from './forecast-questions/store';
import { digestsRouter } from './digests/routes';
import { noDigests, type DigestStore } from './digests/store';
import { itemsRouter } from './items/routes';
import { noItems, type ItemStore } from './items/store';
import { lookupsRouter } from './lookups/routes';
import { noLookups, type LookupStore } from './lookups/store';
import { mapRouter } from './map/routes';
import { noMap, type MapStore } from './map/store';
import { openRouterHosts, type HostStore } from './models/hosts';
import { modelsRouter } from './models/routes';
import { openRouterModels, type ModelStore } from './models/store';
import { chanNewRouter, possiblyNewRouter } from './possibly-new/routes';
import { noNovelty, type NoveltyStore } from './possibly-new/store';
import { readerActionsRouter } from './reader-actions/routes';
import { noReaderActions, type ReaderActionsStore } from './reader-actions/store';
import { researchRouter } from './research/routes';
import { noResearch, type ResearchStore } from './research/store';
import { noTwitter, type TwitterStore } from './twitter/accounts-store';
import { noAsks, type AskStore } from './twitter/asks-store';
import { twitterRouter } from './twitter/routes';
import { trendsRouter } from './trends/routes';
import { noTrends, type TrendsStore } from './trends/store';
import { usersRouter } from './users/routes';
import { noUsers, type UserStore } from './users/store';
import { webSearchRouter } from './web-search/routes';
import { noWebSearch, type WebSearchStore } from './web-search/store';
import { weeklyDigestsRouter } from './weekly-digests/routes';
import { noWeeklyDigests, type WeeklyDigestStore } from './weekly-digests/store';

export interface AppOptions {
  // Who is asking, from the cookie of a request. Required, so that no server is made without saying how it knows its people:
  // main.ts passes Better Auth's, tests and a developer's machine pass `everyone`.
  authenticate: Authenticate;
  authRoutes?: RequestHandler; // Better Auth's handler for /api/auth/...; absent when the login is off
  // The origins a browser may make changes from (BETTER_AUTH_URL). An empty list: no change from a browser. Left out: no check (a developer's
  // machine with the login off, and tests).
  allowedOrigins?: string[];
  // What a failed request answers. Left out or false: "internal error", and the error itself only in the log, so a database message never
  // reaches a caller (some routes are open to people who are not signed in). True, on a developer's machine: the error's text.
  showErrors?: boolean;
  digests?: DigestStore;
  weekly?: WeeklyDigestStore;
  twitter?: TwitterStore;
  asks?: AskStore;
  lookups?: LookupStore; // Research's quick lookups (api/lookups/)
  research?: ResearchStore; // Research's runs (api/research/)
  items?: ItemStore;
  map?: MapStore; // the map: countries over the last days
  trends?: TrendsStore; // the trends: kept items per topic, week by week
  novelty?: NoveltyStore; // possibly new: the kept items that nothing earlier resembles
  countryLeads?: CountryLeadsStore; // countries: what people in a country talk about that the report does not have yet
  forecastQuestions?: ForecastQuestionsStore; // forecasting questions written from the weekly report's top storylines
  readerActions?: ReaderActionsStore; // what the readers marked, copied, downloaded or drew: only written
  usage?: UsageStore; // what each kind of item costs and yields, on Settings → Analysis
  settings?: SettingsStore; // the models chosen on Settings → Analysis
  hosts?: HostStore; // the hosts of a model, for its pin
  models?: ModelStore; // the models a setting could use, on Settings → Analysis
  spend?: SpendStore; // the cost of each stage, on Settings → Analysis
  webSearch?: WebSearchStore; // the web search an analyst makes by hand, for a better source (api/web-search/)
  users?: UserStore; // the Users screen: who has which role (administrators only)
}

export function createApp(options: AppOptions) {
  const { authenticate, authRoutes, allowedOrigins } = options;
  const models = options.models ?? openRouterModels;
  const hostsOf = options.hosts ?? openRouterHosts;
  const app = express();
  app.disable('x-powered-by');

  // Open on purpose: the health check, and Better Auth's own routes. Better Auth reads the request body itself, so its handler must
  // come before any body parser (the one of the twitter router is inside it).
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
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

  // One router per feature. A store left out is an empty one: the route answers, with nothing in it.
  app.use('/me', meRouter());
  app.use('/digests', digestsRouter(options.digests ?? noDigests));
  app.use('/weekly-digests', weeklyDigestsRouter(options.weekly ?? noWeeklyDigests));
  app.use('/map', mapRouter(options.map ?? noMap));
  app.use('/trends', trendsRouter(options.trends ?? noTrends));
  app.use('/possibly-new', possiblyNewRouter(options.novelty ?? noNovelty));
  app.use('/possibly-new-chan', chanNewRouter(options.novelty ?? noNovelty));
  app.use('/country-leads', countryLeadsRouter(options.countryLeads ?? noCountryLeads));
  app.use('/forecast-questions', forecastQuestionsRouter(options.forecastQuestions ?? noForecastQuestions));
  app.use('/reader-actions', readerActionsRouter(options.readerActions ?? noReaderActions));
  app.use('/items', itemsRouter(options.items ?? noItems));
  app.use('/twitter', twitterRouter(options.twitter ?? noTwitter, options.asks ?? noAsks));
  app.use('/lookups', lookupsRouter(options.lookups ?? noLookups));
  app.use('/research', researchRouter(options.research ?? noResearch));
  app.use('/web-search', webSearchRouter(options.webSearch ?? noWebSearch));
  app.use('/users', usersRouter(options.users ?? noUsers));
  app.use('/models', modelsRouter(models, hostsOf));
  app.use(
    '/analysis-settings',
    analysisSettingsRouter(
      options.settings ?? noSettings,
      options.spend ?? noSpend,
      options.usage ?? noUsage,
      models,
      hostsOf,
    ),
  );

  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // A response that does not match its schema (or any other failure) is a server bug. The log always has it in full; the caller gets it
  // only where showErrors says so.
  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    console.error(`${req.method} ${req.originalUrl} failed:`, err);
    const detail =
      err instanceof z.ZodError ? `response does not match its schema: ${z.prettifyError(err)}` : String(err);
    res.status(500).json({ error: options.showErrors ? detail : 'internal error' });
  };
  app.use(onError);

  return app;
}

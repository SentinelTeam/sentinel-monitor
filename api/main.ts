// Start the reading API. Run: pnpm api:dev (restarts on changes) or pnpm api:start.
// The login (Better Auth, api/auth/) is on unless AUTH_MODE=off on a machine that also says NODE_ENV=development (pnpm api:dev does): then
// everyone is an administrator, as before the login existed.
import 'dotenv/config';
import { toNodeHandler } from 'better-auth/node';
import { everyone } from './auth/access';
import { createAuth } from './auth/auth';
import { betterAuthenticate } from './auth/better';
import { authDisabled } from './auth/mode';
import { createApp } from './app';
import { dbSpend } from './analysis-settings/settings';
import { dbUsage } from './analysis-settings/usage';
import { dbSettings } from './analysis-settings/store';
import { dbCountryLeads } from './country-leads/store';
import { dbForecastQuestions } from './forecast-questions/store';
import { dbReaderActions } from './reader-actions/store';
import { dbDigests } from './digests/store';
import { dbItems } from './items/store';
import { dbMap } from './map/store';
import { dbTrends } from './trends/store';
import { dbNovelty } from './possibly-new/store';
import { dbTwitter } from './twitter/accounts-store';
import { dbAsks } from './twitter/asks-store';
import { dbLookups } from './lookups/store';
import { dbResearch } from './research/store';
import { dbUsers } from './users/store';
import { braveWebSearch } from './web-search/store';
import { dbWeeklyDigests } from './weekly-digests/store';

const port = Number(process.env.API_PORT ?? 3006);
// Local only by default. Under docker-compose it listens on all interfaces (API_HOST=0.0.0.0) so the frontend
// container can reach it; compose doesn't publish its port, so it stays off the host's network.
const host = process.env.API_HOST ?? '127.0.0.1';

const off = authDisabled();
const auth = off ? null : createAuth(); // throws without BETTER_AUTH_SECRET: the API does not start on the library's default secret
const publicUrl = process.env.BETTER_AUTH_URL;

const server = createApp({
  authenticate: auth ? betterAuthenticate(auth) : everyone,
  authRoutes: auth ? toNodeHandler(auth) : undefined,
  // With the login on, a change from a browser must come from our own address.
  allowedOrigins: auth ? (publicUrl ? [new URL(publicUrl).origin] : []) : undefined,
  showErrors: process.env.NODE_ENV === 'development', // pnpm api:dev; on the server it is production
  digests: dbDigests,
  weekly: dbWeeklyDigests,
  twitter: dbTwitter,
  asks: dbAsks,
  lookups: dbLookups,
  research: dbResearch,
  items: dbItems,
  map: dbMap,
  trends: dbTrends,
  novelty: dbNovelty,
  countryLeads: dbCountryLeads,
  forecastQuestions: dbForecastQuestions,
  readerActions: dbReaderActions,
  spend: dbSpend,
  usage: dbUsage,
  settings: dbSettings,
  webSearch: braveWebSearch,
  users: dbUsers(),
}).listen(port, host, () => {
  console.log(`reading API on http://${host}:${port}`);
  if (off) console.log('LOGIN OFF (AUTH_MODE=off, NODE_ENV=development): everyone is an administrator');
  else if (!publicUrl)
    console.log('BETTER_AUTH_URL is not set: the Google sign-in cannot work, and no change from a browser is accepted');
});

// Node closes an idle connection after 5 s by default. The pages' server reuses its connections to the API, and a request it sends just
// as the API closes one fails with "other side closed". With a long time here, that moment is rare.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

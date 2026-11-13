// Start the reading API. Run: pnpm api:dev (restarts on changes) or pnpm api:start.
// Stories and the Daily/Weekly reports are mock data for now (api/mock/source.ts). The digests (/digests, /weekly-digests), the Twitter settings and
// asks and the stored items are real: they are read from the database.
// The login (Better Auth, api/auth/) is on unless AUTH_MODE=off on a machine that also says NODE_ENV=development (pnpm api:dev does): then
// everyone is an administrator, as before the login existed.
import 'dotenv/config';
import { toNodeHandler } from 'better-auth/node';
import { everyone } from './auth/access';
import { createAuth } from './auth/auth';
import { betterAuthenticate } from './auth/better';
import { authDisabled } from './auth/mode';
import { createApp } from './app';
import { dbSpend } from './analysis-settings';
import { dbUsage } from './analysis-usage';
import { dbSettings } from './model-settings';
import { dbCountryLeads, fileCountryLeads } from './country-leads';
import { dbDigests } from './digests';
import { dbItems } from './items';
import { dbMap } from './map';
import { dbNovelty } from './possibly-new';
import { mockSource } from './mock/source';
import { dbTwitter } from './twitter-accounts';
import { dbAsks } from './twitter-asks';
import { dbLookups } from './lookups';
import { dbResearch } from './research';
import { dbUsers } from './users';
import { dbWeeklyDigests } from './weekly-digests';

const port = Number(process.env.API_PORT ?? 3006);
// Local only by default. Under docker-compose it listens on all interfaces (API_HOST=0.0.0.0) so the frontend
// container can reach it; compose doesn't publish its port, so it stays off the host's network.
const host = process.env.API_HOST ?? '127.0.0.1';

const off = authDisabled();
const auth = off ? null : createAuth(); // throws without BETTER_AUTH_SECRET in production: the API does not start open
const publicUrl = process.env.BETTER_AUTH_URL;

createApp(mockSource, {
  authenticate: auth ? betterAuthenticate(auth) : everyone,
  authRoutes: auth ? toNodeHandler(auth) : undefined,
  // With the login on, a change from a browser must come from our own address.
  allowedOrigins: auth ? (publicUrl ? [new URL(publicUrl).origin] : []) : undefined,
  digests: dbDigests,
  weekly: dbWeeklyDigests,
  twitter: dbTwitter,
  asks: dbAsks,
  lookups: dbLookups,
  research: dbResearch,
  items: dbItems,
  map: dbMap,
  novelty: dbNovelty,
  // The Countries page: the leads the daily job stored; COUNTRY_LEADS_FILE (made by analyze/experiments/early-signals-export.ts) shows a file instead.
  countryLeads: process.env.COUNTRY_LEADS_FILE ? fileCountryLeads(process.env.COUNTRY_LEADS_FILE) : dbCountryLeads,
  spend: dbSpend,
  usage: dbUsage,
  settings: dbSettings,
  users: dbUsers(),
}).listen(port, host, () => {
  console.log(`reading API (stories: ${mockSource.name}, digests: database) on http://${host}:${port}`);
  if (off) console.log('LOGIN OFF (AUTH_MODE=off, NODE_ENV=development): everyone is an administrator');
  else if (!publicUrl)
    console.log('BETTER_AUTH_URL is not set: the Google sign-in cannot work, and no change from a browser is accepted');
});

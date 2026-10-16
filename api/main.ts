// Start the reading API. Run: pnpm api:dev (restarts on changes) or pnpm api:start.
// Stories and the Daily/Weekly reports are mock data for now (api/mock/source.ts). The digests (/digests, /weekly-digests) are real:
// they are read from the digests and weekly_digests tables.
import 'dotenv/config';
import { createApp } from './app';
import { dbDigests } from './digests';
import { mockSource } from './mock/source';
import { dbTwitter } from './twitter-accounts';
import { dbAsks } from './twitter-asks';
import { dbItems } from './items';
import { dbWeeklyDigests } from './weekly-digests';

const port = Number(process.env.API_PORT ?? 3006);
// Local only by default. Under docker-compose it listens on all interfaces (API_HOST=0.0.0.0) so the frontend
// container can reach it; compose doesn't publish its port, so it stays off the host's network.
const host = process.env.API_HOST ?? '127.0.0.1';

createApp(mockSource, dbDigests, dbWeeklyDigests, dbTwitter, process.env.API_WRITE_TOKEN || undefined, dbAsks, dbItems).listen(port, host, () => {
  console.log(`reading API (stories: ${mockSource.name}, digests: database) on http://${host}:${port}`);
  if (!process.env.API_WRITE_TOKEN) console.log('API_WRITE_TOKEN is not set: the settings routes (/twitter) can be read but not changed');
});

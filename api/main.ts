// Start the reading API. Run: pnpm api:dev (restarts on changes) or pnpm api:start.
// Serves mock data for now (api/mock/source.ts); nothing here touches the database.
import 'dotenv/config';
import { createApp } from './app';
import { mockSource } from './mock/source';

const port = Number(process.env.API_PORT ?? 3006);
// Local only by default. Under docker-compose it listens on all interfaces (API_HOST=0.0.0.0) so the frontend
// container can reach it; compose doesn't publish its port, so it stays off the host's network.
const host = process.env.API_HOST ?? '127.0.0.1';

createApp(mockSource).listen(port, host, () => {
  console.log(`reading API (source: ${mockSource.name}) on http://${host}:${port}`);
});

// Start the reading API. Run: pnpm api:dev (restarts on changes) or pnpm api:start.
// Serves mock data for now (api/mock/source.ts); nothing here touches the database.
import 'dotenv/config';
import { createApp } from './app';
import { mockSource } from './mock/source';

const port = Number(process.env.API_PORT ?? 3006);

createApp(mockSource).listen(port, '127.0.0.1', () => {
  console.log(`reading API (source: ${mockSource.name}) on http://127.0.0.1:${port}`);
});

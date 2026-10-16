import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { drizzleCredentials } from './store/db-url';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './store/schema/index.ts',
  out: './store/migrations',
  dbCredentials: drizzleCredentials(process.env.DATABASE_URL),
  strict: true,
  verbose: true,
});

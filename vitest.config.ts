import { defineConfig } from 'vitest/config';

// Integration tests run against the throwaway Postgres in deploy/test-db.yml (pnpm test:db).
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:test@127.0.0.1:5433/sentinel_test';

const dirs = '{api,collect,analyze,frontend,store,test,tui,mcp}';

export default defineConfig({
  test: {
    projects: [
      {
        // Pure logic: no database, no network. Fast; runs anywhere.
        test: {
          name: 'unit',
          include: [`${dirs}/**/*.test.ts`],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', 'frontend/.next/**'],
          // Modules that import the database client need a URL; nothing in a unit test may use it.
          env: { DATABASE_URL: 'postgres://unit-tests-must-not-connect@127.0.0.1:1/none' },
        },
      },
      {
        // Database behaviour, against the local test database. Files run one at a time (one shared database).
        test: {
          name: 'integration',
          include: [`${dirs}/**/*.int.test.ts`],
          exclude: ['**/node_modules/**'],
          globalSetup: ['test/integration-setup.ts'],
          env: { DATABASE_URL: TEST_DATABASE_URL, DB_POOL_MAX: '5' },
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});

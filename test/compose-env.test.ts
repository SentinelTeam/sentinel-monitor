// deploy/docker-compose.yml hands each service only the settings named under its `environment:`. A setting the code reads and that is not
// named there never reaches the service, which then keeps its default without a word. This test follows the imports of each service's
// command and fails when a setting read on the way is missing from that service's list.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const compose = readFileSync(join(ROOT, 'deploy/docker-compose.yml'), 'utf8');

// Read by the code, and not a setting a server's .env gives a service.
const NOT_PASSED: Record<string, string> = {
  VITEST: 'set by the test runner',
  API_PORT: 'the compose file fixes the port (3006) in the healthcheck and in API_URL',
  MCP_PORT: 'the compose file fixes the port (3007) in the healthcheck and in what it publishes',
  AUTH_MODE: 'only for a developer machine: it does nothing under NODE_ENV=production',
};

// The names under a top-level `x-…:` block or under a service, with those of the blocks it merges in (`<<: *name`, `environment: *name`).
function block(start: RegExp, indent: string): string {
  const lines = compose.split('\n');
  const from = lines.findIndex((l) => start.test(l));
  if (from < 0) throw new Error(`not in the compose file: ${start}`);
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((l) => l.trim() !== '' && !l.startsWith(`${indent} `) && !l.startsWith(`${indent}#`));
  return rest.slice(0, end < 0 ? undefined : end).join('\n');
}
function namesIn(text: string): Set<string> {
  const names = new Set([...text.matchAll(/^\s+([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]!));
  for (const [, anchor] of text.matchAll(/\*([a-z-]+)/g)) {
    if (anchor === 'collector') continue; // build, restart, logging: no settings
    for (const name of namesIn(block(new RegExp(`^x-[a-z-]+: &${anchor}$`), ''))) names.add(name);
  }
  return names;
}
const passedTo = (service: string) => namesIn(block(new RegExp(`^  ${service}:$`), '  '));

// The settings read by a file and by everything it imports from this repo.
function settingsReadFrom(entry: string): Map<string, string> {
  const read = new Map<string, string>();
  const seen = new Set<string>();
  const todo = [join(ROOT, entry)];
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const [, name] of source.matchAll(/\b(?:process\.env|env)\.([A-Z][A-Z0-9_]{2,})\b/g)) {
      if (!read.has(name!)) read.set(name!, file.slice(ROOT.length));
    }
    for (const [, spec] of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const base = normalize(join(dirname(file), spec!));
      const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(
        (f) => existsSync(f) && /\.tsx?$/.test(f),
      );
      if (found) todo.push(found);
    }
  }
  return read;
}

// Each service, and the files that run in its container: its own command, and what `make` or the README runs there with `exec` or `run`.
const SERVICES: Record<string, string[]> = {
  migrate: ['store/migrate-cli.ts'],
  analyze: [
    'analyze/commands/pipeline.ts',
    'analyze/commands/status.ts',
    'analyze/commands/report.ts',
    'analyze/commands/weekly.ts',
  ],
  asks: ['analyze/commands/asks.ts'],
  research: ['analyze/commands/research.ts'],
  places: ['analyze/commands/places.ts'],
  novelty: ['analyze/commands/novelty.ts'],
  'filter-shadow': ['analyze/commands/comment-filter.ts'],
  signals: ['analyze/commands/signals.ts'],
  watch: ['analyze/commands/watch.ts'],
  api: ['api/main.ts', 'api/auth/set-role-cli.ts'],
  mcp: ['mcp/main.ts'],
};

describe('the settings the compose file hands to each service', () => {
  it('reads the names of a service, with those it merges in', () => {
    expect([...passedTo('migrate')].sort()).toEqual([
      'DATABASE_URL',
      'DB_POOLER',
      'DB_POOL_MAX',
      'MIGRATE_DATABASE_URL',
    ]);
    expect(passedTo('watch').has('OPENROUTER_API_KEY')).toBe(true);
    expect(passedTo('watch').has('SLACK_WEBHOOK_URL')).toBe(true);
  });

  it.each(Object.entries(SERVICES))('%s is handed every setting its code reads', (service, entries) => {
    const passed = passedTo(service);
    const missing = entries
      .flatMap((entry) => [...settingsReadFrom(entry)])
      .filter(([name]) => !passed.has(name) && !(name in NOT_PASSED))
      .map(([name, file]) => `${name} (${file})`);
    expect([...new Set(missing)].sort()).toEqual([]);
  });

  it('keeps the secrets of one part away from the others', () => {
    for (const worker of [
      'analyze',
      'asks',
      'research',
      'places',
      'novelty',
      'filter-shadow',
      'signals',
      'watch',
      'mcp',
    ]) {
      for (const secret of [
        'BETTER_AUTH_SECRET',
        'GOOGLE_CLIENT_SECRET',
        'RAPIDAPI_KEY',
        'REDDIT_1_PASSWORD',
        'POSTGRES_PASSWORD',
      ]) {
        expect(passedTo(worker).has(secret), `${worker} is handed ${secret}`).toBe(false);
      }
    }
    for (const secret of ['RAPIDAPI_KEY', 'REDDIT_1_PASSWORD', 'SLACK_WEBHOOK_URL', 'POSTGRES_PASSWORD']) {
      expect(passedTo('api').has(secret), `api is handed ${secret}`).toBe(false);
    }
    expect([...passedTo('migrate')].filter((n) => !/DATABASE_URL|^DB_/.test(n))).toEqual([]);
  });
});

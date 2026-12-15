// .env.example is where a person finds what can be set. Two things are checked, so the file and the code cannot drift apart quietly:
//   1. every setting the code reads is named in .env.example, or is in NOT_LISTED below with the reason;
//   2. every setting .env.example offers is read somewhere (the code or the compose file).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const example = read('.env.example');

// Read by the code and left out of .env.example on purpose.
const NOT_LISTED: Record<string, string> = {
  // settings for tuning, in the table of analyze/README.md and explained in analyze/config.ts
  PREFILTER_COMMENT_MAX_CHARS: 'tuning',
  PREFILTER_AUDIT_EVERY: 'tuning',
  ANALYSIS_ANSWER_TRIES: 'tuning',
  // the terminal reader's own, in tui/README.md
  SENTINEL_COOKIE: 'tui',
  // set by a tool or by the system, not by a person in .env
  NODE_ENV: 'system',
  VITEST: 'system',
  TEST_DATABASE_URL: 'tests',
  DISPLAY: 'system',
  WAYLAND_DISPLAY: 'system',
  XDG_STATE_HOME: 'system',
};

// The names read as process.env.NAME, or as env.NAME where a function takes the environment as `env`.
export function settingsRead(source: string): string[] {
  return [...source.matchAll(/\b(?:process\.env|env)\.([A-Z][A-Z0-9_]{2,})\b/g)].map((m) => m[1]!);
}

const code = execFileSync(
  'git',
  ['ls-files', 'api', 'analyze', 'collect', 'store', 'frontend', 'tui', 'mcp', 'drizzle.config.ts'],
  {
    cwd: ROOT,
    encoding: 'utf8',
  },
)
  .split('\n')
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|\/tests\/|\/experiments\//.test(f));
const readByCode = new Set(code.flatMap((f) => settingsRead(read(f))));

describe('.env.example and the code', () => {
  it('finds the settings a file reads', () => {
    expect(
      settingsRead('const a = process.env.API_PORT ?? 1; const b = (env = process.env) => env.AUTH_MODE;'),
    ).toEqual(['API_PORT', 'AUTH_MODE']);
  });

  it('names every setting the code reads', () => {
    const missing = [...readByCode]
      .filter((name) => !new RegExp(`\\b${name}\\b`).test(example) && !(name in NOT_LISTED))
      .sort();
    expect(missing).toEqual([]);
  });

  it('offers no setting that nothing reads', () => {
    const offered = [...example.matchAll(/^#? ?([A-Z][A-Z0-9_]{2,})=/gm)].map((m) => m[1]!);
    const everything = code.map(read).join('\n') + read('deploy/docker-compose.yml');
    // REDDIT_<n>_<NAME> is read by its number (collect/reddit/client.ts)
    const unread = offered.filter(
      (name) => !new RegExp(`\\b${name}\\b`).test(everything) && !/^REDDIT_\d+_/.test(name),
    );
    expect([...new Set(unread)].sort()).toEqual([]);
  });
});

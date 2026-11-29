// The migrations of the database in DATABASE_URL: says which are waiting, asks, and applies them. Run: pnpm db:migrate
//   pnpm db:migrate           lists what is waiting and asks "Apply them now? [y/N]". It needs a terminal to ask in.
//   pnpm db:migrate --yes     applies without asking (a script, CI).
//   pnpm db:migrate --check   only lists. It changes nothing and never fails: the compose service `migrate` runs this before the others start,
//                             and a database it cannot reach must not keep them from starting.
// On the server: docker compose --env-file .env -f deploy/docker-compose.yml run --build --rm migrate pnpm -s db:migrate   (`make deploy` does it before it starts anything)
// MIGRATE_DATABASE_URL, when set, is used in place of DATABASE_URL: the direct address of a database whose services go through a connection pool.
// How it knows what is waiting: the header of store/migrate.ts.
import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { applyMigrations, migrationError, waitingMigrations } from './migrate';

const args = process.argv.slice(2).filter((a) => a !== '--');
const check = args.includes('--check');
const yes = args.includes('--yes');
const unknown = args.filter((a) => a !== '--check' && a !== '--yes');
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(' ')}. Usage: pnpm db:migrate [--yes | --check]`);
  process.exit(2);
}

const url = process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  process.exit(check ? 0 : 2);
}
const where = (() => {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return 'the database in DATABASE_URL';
  }
})();
const HOW =
  'docker compose --env-file .env -f deploy/docker-compose.yml run --build --rm migrate pnpm -s db:migrate   (or: make migrate)';

async function main(): Promise<number> {
  let state: Awaited<ReturnType<typeof waitingMigrations>>;
  try {
    state = await waitingMigrations(url!);
  } catch (e) {
    console.error(`Could not read the migrations of the database   (${where})\n  ${migrationError(e)}`);
    return check ? 0 : 1;
  }
  const { waiting, applied } = state;
  if (waiting.length === 0) {
    console.log(`The database is up to date: ${applied} migrations applied   (${where})`);
    return 0;
  }
  console.log(
    applied === 0
      ? `This database has no tables yet: all ${waiting.length} migrations are waiting   (${where})`
      : `${waiting.length} ${waiting.length === 1 ? 'migration is' : 'migrations are'} waiting   (${where})\n  ${waiting.join('\n  ')}`,
  );
  if (check) {
    console.log(
      `Nothing was applied. The services start anyway, and what needs a missing table will fail until you apply them:\n  ${HOW}`,
    );
    return 0;
  }
  if (!yes) {
    if (!process.stdin.isTTY) {
      console.error('Nothing was applied: there is no terminal to ask in. Run it in one, or add --yes.');
      return 1;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question('Apply them now? [y/N] ')).trim().toLowerCase();
    rl.close();
    if (answer !== 'y' && answer !== 'yes') {
      console.log('Nothing was applied.');
      return 0;
    }
  }
  try {
    const done = await applyMigrations(url!);
    console.log(
      `${done.applied} ${done.applied === 1 ? 'migration' : 'migrations'} applied, ${done.total} in all   (${where})`,
    );
    return 0;
  } catch (e) {
    console.error(`The migrations failed, and none of them was applied   (${where})\n  ${migrationError(e)}`);
    return 1;
  }
}

process.exit(await main());

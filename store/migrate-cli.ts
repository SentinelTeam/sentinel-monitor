// Apply the migrations to the database in DATABASE_URL, and say which database and how many. Run: pnpm db:migrate
// On the server: docker compose -f deploy/docker-compose.yml run --rm api pnpm -s db:migrate
import 'dotenv/config';
import { applyMigrations, migrationError } from './migrate';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  process.exit(2);
}
const where = (() => {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return 'the database in DATABASE_URL';
  }
})();

try {
  const { applied, total } = await applyMigrations(url);
  console.log(
    applied === 0
      ? `Nothing new: ${total} migrations were already applied   (${where})`
      : `${applied} ${applied === 1 ? 'migration' : 'migrations'} applied, ${total} in all   (${where})`,
  );
} catch (e) {
  console.error(`The migrations failed, and none of the new ones was applied   (${where})\n  ${migrationError(e)}`);
  process.exit(1);
}

// Skip the comments that are waiting for stage 1 and are older than PIPELINE.commentMaxAgeHours (analyze/lib/expire.ts).
//   pnpm analyze:expire-comments                    a dry run: only counts
//   pnpm analyze:expire-comments -- --apply         does it, in chunks of 20,000
//   pnpm analyze:expire-comments -- --hours 36      another limit (the default is COMMENT_MAX_AGE_HOURS, 24)
// On the server: docker compose -f deploy/docker-compose.yml exec analyze pnpm -s analyze:expire-comments -- --apply
import { client as sql } from '../store/db';
import { PIPELINE } from './config';
import { expireStaleComments } from './lib/expire';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const apply = process.argv.includes('--apply');
const hours = Number(arg('hours') ?? PIPELINE.commentMaxAgeHours);

const r = await expireStaleComments({ hours, apply, log: (l) => console.log(l) });
console.log(
  apply
    ? `done: ${r.skipped.toLocaleString('en-US')} comments skipped (reason stale-comment)`
    : 'dry run: nothing changed. Add --apply to skip them.',
);
await sql.end();

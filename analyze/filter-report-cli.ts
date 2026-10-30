// What shadow mode found: the filter's score against what stage 1 and stage 2 decided (analyze/steps/filter-report.ts). Read only; numbers, no text.
//   pnpm analyze:filter-report                        the last 7 days at the default cut-off (0.0171)
//   pnpm analyze:filter-report -- --days 1 --cut 0.01
// On the server: docker compose -f deploy/docker-compose.yml exec analyze pnpm -s analyze:filter-report
import { client as sql } from '../store/db';
import { FILTER_SHADOW } from './config';
import { DEFAULT_CUT, filterReport, formatReport } from './steps/filter-report';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const r = await filterReport({
  model: FILTER_SHADOW.model,
  days: Number(arg('days') ?? 7),
  cut: Number(arg('cut') ?? DEFAULT_CUT),
});
console.log(formatReport(r));
await sql.end();

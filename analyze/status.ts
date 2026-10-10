// How analysis is going, in a few lines: the queue by state, what it spent, the latest digests, what failed.
// Run: pnpm analyze:status   (on the server: make status)
import { client as sql } from '../store/db';
import { COLLECTORS, describe, lastCollected } from './lib/collect-health';

const n = (x: number) => x.toLocaleString('en-US');
const usd = (x: number | string | null) => `$${Number(x ?? 0).toFixed(2)}`;

try {
  const states = await sql<{ state: string; n: number }[]>`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY 1`;
  const order = ['pending_1', 'pending_2', 'ready', 'reported', 'rejected_1', 'rejected_2', 'skipped', 'failed'];
  const byState = new Map(states.map((r) => [r.state, r.n]));
  console.log('QUEUE   ' + (order.filter((s) => byState.has(s)).map((s) => `${s} ${n(byState.get(s)!)}`).join(' · ') || 'empty'));

  const kinds = await sql<{ kind: string; n: number }[]>`SELECT kind, count(*)::int AS n FROM analyzable_items WHERE state = 'pending_1' GROUP BY 1 ORDER BY 2 DESC`;
  if (kinds.length) console.log('WAITING ' + kinds.map((k) => `${k.kind} ${n(k.n)}`).join(' · '));

  const [hour] = await sql`SELECT coalesce(sum(cost_usd), 0) AS usd, count(*)::int AS calls FROM llm_spend WHERE at > now() - interval '1 hour'`;
  const [day] = await sql`SELECT coalesce(sum(cost_usd), 0) AS usd, count(*)::int AS calls FROM llm_spend WHERE at > now() - interval '24 hours'`;
  const [all] = await sql`SELECT coalesce(sum(cost_usd), 0) AS usd FROM llm_spend`;
  console.log(`SPEND   last hour ${usd(hour!.usd)} (${n(hour!.calls)} calls) · last 24 h ${usd(day!.usd)} · total ${usd(all!.usd)}`);
  const stages = await sql`SELECT stage, sum(cost_usd) AS usd, count(*)::int AS calls FROM llm_spend WHERE at > now() - interval '24 hours' GROUP BY 1 ORDER BY 1`;
  if (stages.length) console.log('        24 h by stage: ' + stages.map((s) => `${s.stage} ${usd(s.usd)} (${n(s.calls)} calls)`).join(' · '));

  const digests = await sql`SELECT id::int, date::text, created_at::text, content->'counts' AS counts FROM digests ORDER BY id DESC LIMIT 3`;
  for (const d of digests) {
    const c = d.counts as { items?: number; points?: number; sections?: number } | null;
    console.log(`DIGEST  ${d.date} (id ${d.id}) ${c?.items ?? '?'} items, ${c?.points ?? '?'} points, ${c?.sections ?? '?'} sections · made ${new Date(d.created_at as string).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  }
  if (!digests.length) console.log('DIGEST  none yet');

  const last = await lastCollected();
  const health = COLLECTORS.map((c) => describe(last[c.name], new Date(), c.name));
  console.log('COLLECT ' + health.map((h) => h.text).join(' · '));
  if (health.some((h) => h.stale)) console.log('        !!! a collector has stored nothing for too long: look at its logs (make logs s=<service>)');

  const failed = await sql<{ error: string | null; n: number }[]>`SELECT left(last_error, 80) AS error, count(*)::int AS n FROM analyzable_items WHERE state = 'failed' GROUP BY 1 ORDER BY 2 DESC LIMIT 3`;
  if (failed.length) console.log('FAILED  ' + failed.map((f) => `${n(f.n)} × ${f.error ?? '(no error)'}`).join(' | '));
} finally {
  await sql.end();
}

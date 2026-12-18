// The pipeline's loops (docs/designs/analysis-pipeline.md): enqueue, stage 1 workers, stage 2 workers, the report.
// Each loop works until it finds nothing to do, then waits. A loop that fails logs and tries again; one loop failing
// never stops the others. stop() lets every loop finish the batch it holds.
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { PIPELINE } from '../config';
import { workerName } from '../lib/queue';
import { enqueue } from './enqueue';
import { reportDue, reportOnce, reportWindow } from './report';
import { stage1Once } from './stage1';
import { stage2Once } from './stage2';
import { weeklyDue, weeklyOnce } from './weekly';
import { FORECAST_JOB, forecastDue, forecastOnce } from '../forecast/job';

// The states the status line counts: the items still on their way (waiting for a stage, kept and not yet in a report, failed). The finished ones
// (skipped, rejected, reported) are tens of millions of rows: counting them read the whole table every few minutes. `make status` counts them all.
const LIVE_STATES = ['pending_1', 'pending_2', 'ready', 'failed'];

export interface PipelineOptions {
  dailyCapUsd?: number; // no value = no cap
  idleMs?: number; // wait of a loop that found nothing
  errorMs?: number; // wait after a loop failed
  reportCheckMs?: number; // how often to look whether a report is due
  statusEveryMs?: number; // how often to log the queue by state (the live states)
  stage1Workers?: number;
  stage2Workers?: number;
  now?: () => Date; // for tests
  log?: (message: string) => void;
}

export function startPipeline(opts: PipelineOptions = {}): { stop: () => Promise<void> } {
  const idleMs = opts.idleMs ?? PIPELINE.idleSeconds * 1000;
  const errorMs = opts.errorMs ?? 30_000;
  const reportCheckMs = opts.reportCheckMs ?? 60_000;
  const statusEveryMs = opts.statusEveryMs ?? 5 * 60_000;
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? ((m: string) => console.log(`${new Date().toISOString()} ${m}`));

  let stopping = false;
  const wakers = new Set<() => void>();
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        wakers.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      wakers.add(wake);
    });

  // step() returns how much work it did; 0 = nothing, so wait.
  async function loop(name: string, waitMs: number, step: () => Promise<number>, hungAfterMinutes = 20) {
    while (!stopping) {
      let did: number;
      // A step is a few LLM calls (each up to 3 minutes, 3 tries) and some queries; longer than this it is stuck.
      const disarm = exitIfHung(`[${name}]`, hungAfterMinutes);
      try {
        did = await step();
        disarm();
      } catch (e) {
        disarm();
        log(`[${name}] failed: ${errorText(e)}`);
        if (!stopping) await sleep(errorMs);
        continue;
      }
      if (!did && !stopping) await sleep(waitMs);
    }
  }

  const loops: Promise<void>[] = [];

  loops.push(
    loop('enqueue', idleMs, async () => {
      const r = await enqueue();
      if (r.queued || r.skipped) log(`[enqueue] ${r.queued} queued, ${r.skipped} skipped by the rules`);
      return r.queued + r.skipped;
    }),
  );
  for (let i = 0; i < (opts.stage1Workers ?? PIPELINE.stage1Workers); i++) {
    const owner = workerName(`stage1-${i}`);
    loops.push(loop(`stage1-${i}`, idleMs, () => stage1Once(owner, opts.dailyCapUsd)));
  }
  for (let i = 0; i < (opts.stage2Workers ?? PIPELINE.stage2Workers); i++) {
    const owner = workerName(`stage2-${i}`);
    loops.push(loop(`stage2-${i}`, idleMs, () => stage2Once(owner, opts.dailyCapUsd)));
  }
  const reportOwner = workerName('report');
  loops.push(
    loop(
      'report',
      reportCheckMs,
      async () => {
        if (!(await reportDue(now()))) return 0;
        // The report of the day that just ended: the items PUBLISHED in it, not everything that happens to be ready. (Backfilled
        // days and a backlog make "ready" hold items from many days; each day gets its own report, `analyze:report --date`.)
        const out = await reportOnce(reportOwner, {
          now: now(),
          window: reportWindow(now()),
          dailyCapUsd: opts.dailyCapUsd,
          log,
        });
        if (out.status === 'failed') log(`[report] failed, will try again: ${out.error}`);
        return out.status === 'done' ? 1 : 0;
      },
      60,
    ), // a big day is many LLM calls, one after another
  );
  const weeklyOwner = workerName('weekly');
  loops.push(
    loop(
      'weekly',
      reportCheckMs,
      async () => {
        // The general weekly first, then the weeklies about a topic. Each is due on its own; a failed one is tried again a minute later.
        let did = 0;
        for (const topic of [undefined, ...PIPELINE.weeklyTopics]) {
          if (!(await weeklyDue(now(), topic))) continue;
          const out = await weeklyOnce(weeklyOwner, { now: now(), dailyCapUsd: opts.dailyCapUsd, topic, log });
          if (out.status === 'failed') log(`[weekly${topic ? ` ${topic}` : ''}] failed, will try again: ${out.error}`);
          if (out.status === 'done') did = 1;
        }
        // The forecasting questions of the newest general weekly (analyze/forecast/job.ts), once per weekly, when FORECAST=on. A run that
        // fails is not tried again by itself: it has spent money, so `pnpm analyze:forecast -- --again` is a person's decision.
        if (FORECAST_JOB.enabled && (await forecastDue())) {
          const out = await forecastOnce(weeklyOwner, { now: now(), dailyCapUsd: opts.dailyCapUsd, log });
          if (out.status === 'failed') log(`[forecast] failed: ${out.error}`);
          if (out.status === 'done') did = 1;
        }
        return did;
      },
      60,
    ),
  );
  loops.push(
    loop('status', statusEveryMs, async () => {
      const rows = await sql<
        { state: string; n: number }[]
      >`SELECT state, count(*)::int AS n FROM analyzable_items WHERE state = ANY(${LIVE_STATES}::text[]) GROUP BY state ORDER BY state`;
      log(`[queue] ${rows.map((r) => `${r.state} ${r.n}`).join(' · ') || 'empty'}`);
      return 0;
    }),
  );

  return {
    async stop() {
      stopping = true;
      for (const wake of [...wakers]) wake();
      await Promise.all(loops);
    },
  };
}

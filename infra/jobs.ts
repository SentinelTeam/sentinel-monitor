// The scheduled jobs, in one long-running process (the `jobs` container):
//   news     pnpm collect:news   every 30 minutes
//   analyze  pnpm analyze        every 15 minutes; right away again while items are waiting (exit code 3)
//   digest   pnpm digest         every day at 06:00 UTC
// Each job runs one at a time (never overlapping itself) and its output goes to this process's stdout.
import { spawn, type ChildProcess } from 'node:child_process';

const MINUTE = 60_000;
const running = new Set<ChildProcess>();
let stopping = false;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = () => new Date().toISOString().slice(0, 19) + 'Z';

function run(name: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    console.log(`${stamp()} [${name}] start: pnpm ${args.join(' ')}`);
    const child = spawn('pnpm', ['-s', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    const prefix = (data: Buffer) =>
      data
        .toString()
        .split('\n')
        .filter(Boolean)
        .forEach((line) => console.log(`[${name}] ${line}`));
    child.stdout.on('data', prefix);
    child.stderr.on('data', prefix);
    child.on('close', (code) => {
      running.delete(child);
      console.log(`${stamp()} [${name}] exit ${code}`);
      resolve(code ?? 1);
    });
  });
}

async function every(name: string, args: string[], intervalMs: number, againOnExit3 = false) {
  while (!stopping) {
    const code = await run(name, args);
    if (stopping) break;
    if (againOnExit3 && code === 3) continue; // more items waiting
    await sleep(intervalMs);
  }
}

async function dailyAt(name: string, args: string[], hourUtc: number) {
  while (!stopping) {
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    console.log(`${stamp()} [${name}] next run at ${next.toISOString()}`);
    // Sleep in short steps so a stop request isn't stuck behind a long sleep.
    while (!stopping && Date.now() < next.getTime()) await sleep(Math.min(MINUTE, next.getTime() - Date.now()));
    if (!stopping) await run(name, args);
  }
}

const stop = () => {
  if (stopping) return;
  stopping = true;
  console.log(`${stamp()} stopping: waiting for ${running.size} job(s) to finish`);
  for (const child of running) child.kill('SIGTERM');
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

await Promise.all([
  every('news', ['collect:news'], 30 * MINUTE),
  every('analyze', ['analyze', '--', '--max-items', '2000', '--max-cost', '3'], 15 * MINUTE, true),
  dailyAt('digest', ['digest'], 6),
]);
console.log(`${stamp()} stopped`);

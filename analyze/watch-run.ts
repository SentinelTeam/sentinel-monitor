// The watcher: every 5 minutes checks the OpenRouter credit and that the analysis is still paying for calls, and says so in Slack when not.
// What it checks: analyze/lib/watch.ts. Run: pnpm analyze:watch
// SLACK_WEBHOOK_URL in .env is where it speaks (an incoming webhook); without it the messages only go to the log.
// WATCH_LOW_CREDIT_USD (25), WATCH_SILENCE_MINUTES (60) and WATCH_REMIND_HOURS (6) change the limits. It only reads, and has no other effect.
import { errorText } from '../collect/_shared/util';
import { client as sql } from '../store/db';
import { lookOnce, messagesFor, say, WATCH, type Problem } from './lib/watch';

let stopping = false;
let wake: () => void = () => {};
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

console.log(
  `Watcher started · credit warning below $${WATCH.lowCreditUsd} · silence after ${WATCH.silenceMinutes} min · ${process.env.SLACK_WEBHOOK_URL ? 'Slack on' : 'no SLACK_WEBHOOK_URL: log only'}`,
);
const loop = (async () => {
  let told = new Map<Problem['key'], number>();
  while (!stopping) {
    try {
      const out = messagesFor(await lookOnce(), told, Date.now());
      // `told` moves on only for what was said, so a message Slack refused is tried again at the next look.
      for (const m of out.messages) await say(m);
      told = out.told;
    } catch (e) {
      console.error(`${new Date().toISOString()} [watch] failed: ${errorText(e)}`);
    }
    if (!stopping) await sleep(WATCH.intervalMs);
  }
})();

const stop = async () => {
  if (stopping) return;
  stopping = true;
  wake();
  await loop;
  await sql.end();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

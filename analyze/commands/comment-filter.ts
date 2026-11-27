// The shadow-mode worker of the filter in front of stage 1: scores the comments that stage 1 judged, until stopped. What it does: analyze/steps/filter-shadow.ts.
// Run: pnpm analyze:filter-shadow
// Off unless FILTER_SHADOW=on in .env (it starts and waits). Needs FILTER_URL and FILTER_KEY (the Modal endpoint and its secret) and migration 0018.
// One worker only. It costs GPU time on Modal, not OpenRouter credit: the cap is FILTER_SHADOW_PER_DAY scores in 24 hours (default 100,000).
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { COMMENT_FILTER, FILTER_SHADOW } from '../config';
import { filterLiveOnce } from '../steps/filter-live';
import { filterShadowOnce } from '../steps/filter-shadow';

const LIVE = COMMENT_FILTER.enabled; // the filter in front of stage 1 is on: this worker scores the waiting comments (analyze/steps/filter-live.ts), not the judged ones
const IDLE_MS = (LIVE ? COMMENT_FILTER.everyMinutes : 10) * 60_000; // nothing to do: the GPU on Modal starts cold for each wake-up and is billed while it waits to scale down, so wake rarely and score the lot
const OFF_MS = 5 * 60_000;
const ERROR_MS = 60_000; // the endpoint is down or slow: try again in a minute, whatever the reason (no GPU is billed while it fails)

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

const ready = (FILTER_SHADOW.enabled || LIVE) && FILTER_SHADOW.url && FILTER_SHADOW.key;
console.log(
  ready
    ? LIVE
      ? `Filter worker started (LIVE, in front of stage 1) · ${FILTER_SHADOW.model} · cut ${COMMENT_FILTER.cut} · every ${COMMENT_FILTER.everyMinutes} min · at most ${COMMENT_FILTER.perDay.toLocaleString('en-US')} a day`
      : `Filter shadow worker started · ${FILTER_SHADOW.model} · at most ${FILTER_SHADOW.perDay.toLocaleString('en-US')} a day`
    : 'Filter shadow worker started, but FILTER_SHADOW is not "on" or FILTER_URL / FILTER_KEY are missing in .env: waiting',
);
const loop = (async () => {
  while (!stopping) {
    if (!ready) {
      await sleep(OFF_MS);
      continue;
    }
    // A slice is one request (up to the timeout, with a cold start) and two queries; longer than this it is stuck.
    const disarm = exitIfHung('[filter-shadow]', 10);
    try {
      const did = LIVE ? await filterLiveOnce() : await filterShadowOnce();
      disarm();
      if (did === 0 && !stopping) await sleep(IDLE_MS);
    } catch (e) {
      disarm();
      console.error(`${new Date().toISOString()} [filter-shadow] failed: ${errorText(e)}`);
      if (!stopping) await sleep(ERROR_MS);
    }
  }
})();

const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('Stopping: the slice in hand is finished first');
  wake();
  await loop;
  await sql.end();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

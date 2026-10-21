// RapidAPI twitter-api45 client: one key, one request at a time.
// Spaces requests so the plan's quota lasts until it resets. See docs/designs/twitter-collector.html.
import 'dotenv/config';
import type { Timeline } from './timeline';

const HOST = 'twitter-api45.p.rapidapi.com';
const MIN_SPACING_MS = 600; // what the old worker used; the API has never complained at this pace

// The API answered with an error the caller should act on.
export class TwitterApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    message: string,
  ) {
    super(`twitter-api45 ${status} on ${path}: ${message}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class TwitterClient {
  // Plan quota, as last reported in the x-ratelimit-requests-* headers.
  limit: number | null = null;
  remaining: number | null = null;
  resetAt: number | null = null;
  nextRequestAt = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly key: string) {}

  static fromEnv(env = process.env): TwitterClient {
    if (!env.RAPIDAPI_KEY) throw new Error('RAPIDAPI_KEY is not set (see .env.example)');
    return new TwitterClient(env.RAPIDAPI_KEY);
  }

  // One page of an account's timeline, newest first. null when the API returns nothing for the
  // username (it answers 200 with an empty body for accounts that don't exist).
  timeline(username: string, cursor?: string): Promise<Timeline | null> {
    const run = this.queue.then(() => this.request(username, cursor));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async request(username: string, cursor?: string): Promise<Timeline | null> {
    const url = new URL(`https://${HOST}/timeline.php`);
    url.searchParams.set('screenname', username);
    if (cursor) url.searchParams.set('cursor', cursor);

    for (let attempt = 1; ; attempt++) {
      await this.pace();
      const res = await fetch(url, {
        headers: { 'x-rapidapi-host': HOST, 'x-rapidapi-key': this.key },
        signal: AbortSignal.timeout(20_000),
      });
      this.readQuota(res.headers);

      if (res.ok) {
        const text = await res.text();
        if (!text.trim()) return null;
        const body = JSON.parse(text) as Timeline;
        if (body.status && body.status !== 'ok')
          throw new TwitterApiError(res.status, url.pathname, `status ${body.status}`);
        return body;
      }
      if (res.status === 429 && attempt <= 3) {
        await sleep((Number(res.headers.get('retry-after')) || 60) * 1000);
        continue;
      }
      if (res.status >= 500 && attempt <= 3) {
        await sleep(2_000 * attempt);
        continue;
      }
      throw new TwitterApiError(res.status, url.pathname, (await res.text()).slice(0, 200));
    }
  }

  // At least MIN_SPACING_MS apart, and slower when needed to spread what's left of the quota
  // evenly until it resets.
  private async pace(): Promise<void> {
    const now = Date.now();
    let spacing = MIN_SPACING_MS;
    if (this.remaining !== null && this.resetAt !== null && this.resetAt > now) {
      spacing = Math.max(spacing, (this.resetAt - now) / Math.max(this.remaining, 1));
    }
    const wait = Math.max(this.nextRequestAt - now, 0);
    if (wait > 0) await sleep(wait);
    this.nextRequestAt = Date.now() + spacing;
  }

  private readQuota(headers: Headers): void {
    const limit = headers.get('x-ratelimit-requests-limit');
    const remaining = headers.get('x-ratelimit-requests-remaining');
    const reset = headers.get('x-ratelimit-requests-reset'); // seconds until the quota resets
    if (limit !== null) this.limit = Number(limit);
    if (remaining !== null) this.remaining = Number(remaining);
    if (reset !== null) this.resetAt = Date.now() + Number(reset) * 1000;
  }

  // Quota, for the log.
  status(): string {
    if (this.remaining === null || this.limit === null) return 'quota unknown';
    const days = this.resetAt ? ((this.resetAt - Date.now()) / 86_400_000).toFixed(1) : '?';
    return `quota ${this.remaining.toLocaleString('en-US')} / ${this.limit.toLocaleString('en-US')} left, resets in ${days} d`;
  }
}

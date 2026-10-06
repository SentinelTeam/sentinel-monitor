// Reddit OAuth client: one instance per API key.
// Spends that key's budget evenly using Reddit's X-Ratelimit-* headers. See docs/designs/reddit-collector.md.
import 'dotenv/config';

export interface RedditKey {
  slot: number; // REDDIT_<slot>_*
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  userAgent: string;
}

// Reddit answered with an error the caller should act on (403 private, 404 banned/missing, ...).
export class RedditError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    message: string,
  ) {
    super(`Reddit ${status} on ${path}: ${message}`);
  }
}

// Every complete REDDIT_<n>_* group in the environment, from n = 1 upwards.
export function loadKeys(env = process.env): RedditKey[] {
  const keys: RedditKey[] = [];
  for (let slot = 1; env[`REDDIT_${slot}_CLIENT_ID`]; slot++) {
    const get = (name: string) => {
      const value = env[`REDDIT_${slot}_${name}`];
      if (!value) throw new Error(`REDDIT_${slot}_${name} is not set (see .env.example)`);
      return value;
    };
    keys.push({
      slot,
      clientId: get('CLIENT_ID'),
      clientSecret: get('CLIENT_SECRET'),
      username: get('USERNAME'),
      password: get('PASSWORD'),
      userAgent: get('USER_AGENT'),
    });
  }
  if (keys.length === 0) throw new Error('No Reddit keys found: set REDDIT_1_* in .env (see .env.example)');
  return keys;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class RedditClient {
  private token: string | null = null;
  private tokenExpiresAt = 0;

  // Budget, as last reported by Reddit. Starts at the documented 100 per 10-minute window
  // average until the first response tells us the real numbers.
  remaining = 100;
  used = 0;
  resetAt = Date.now() + 60_000;
  nextRequestAt = 0;
  pending = 0; // requests queued or in flight on this key
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly key: RedditKey) {}

  // GET an OAuth API path, e.g. get('/r/worldnews/new', { limit: 100 }). Requests on one key run one at a time.
  get<T = unknown>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    this.pending++;
    const run = this.queue.then(() => this.request<T>(path, params)).finally(() => this.pending--);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async request<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(path, 'https://oauth.reddit.com');
    url.searchParams.set('raw_json', '1'); // otherwise Reddit HTML-escapes text inside the JSON
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));

    for (let attempt = 1; ; attempt++) {
      await this.pace();
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${await this.accessToken()}`, 'User-Agent': this.key.userAgent },
        signal: AbortSignal.timeout(15_000),
      });
      this.readBudget(res.headers);

      if (res.ok) return (await res.json()) as T;

      if (res.status === 401 && attempt === 1) {
        this.token = null; // token expired or revoked: get a new one and retry once
        continue;
      }
      if (res.status === 429 && attempt <= 3) {
        const retryAfter = Number(res.headers.get('retry-after')) * 1000 || this.resetAt - Date.now();
        await sleep(Math.max(retryAfter, 5_000));
        continue;
      }
      if (res.status >= 500 && attempt <= 3) {
        await sleep(2_000 * attempt);
        continue;
      }
      throw new RedditError(res.status, url.pathname, (await res.text()).slice(0, 200));
    }
  }

  // Spread the remaining requests evenly over the time left in the window.
  private async pace(): Promise<void> {
    const now = Date.now();
    if (now >= this.resetAt) {
      this.remaining = Math.max(this.remaining, 1);
    }
    const msLeft = Math.max(this.resetAt - now, 0);
    const spacing = this.remaining > 1 ? msLeft / this.remaining : msLeft;
    const wait = Math.max(this.nextRequestAt - now, 0);
    if (wait > 0) await sleep(wait);
    this.nextRequestAt = Date.now() + spacing;
  }

  private readBudget(headers: Headers): void {
    const remaining = headers.get('x-ratelimit-remaining');
    const used = headers.get('x-ratelimit-used');
    const reset = headers.get('x-ratelimit-reset');
    if (remaining !== null) this.remaining = Math.floor(Number(remaining));
    if (used !== null) this.used = Number(used);
    if (reset !== null) this.resetAt = Date.now() + Number(reset) * 1000;
  }

  // Script-app password grant. Tokens last an hour; renew a minute early.
  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt - 60_000) return this.token;
    const res = await fetch('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.key.clientId}:${this.key.clientSecret}`).toString('base64')}`,
        'User-Agent': this.key.userAgent,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'password',
        username: this.key.username,
        password: this.key.password,
        scope: 'read',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !body.access_token) {
      throw new RedditError(res.status, '/api/v1/access_token', body.error ?? 'no access_token in response');
    }
    this.token = body.access_token;
    this.tokenExpiresAt = Date.now() + (body.expires_in ?? 3600) * 1000;
    return this.token;
  }
}

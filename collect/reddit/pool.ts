// A pool of Reddit keys. Each request goes to the key that can send it soonest.
// A key that can't authenticate is set aside for a while; the others carry on.
import { RedditClient, RedditError, type RedditKey } from './client';

const KEY_DOWN_MS = 15 * 60_000;

export class KeyPool {
  private readonly clients: RedditClient[];
  private readonly downUntil = new Map<RedditClient, number>();

  constructor(keys: RedditKey[]) {
    this.clients = keys.map((key) => new RedditClient(key));
  }

  get size(): number {
    return this.clients.length;
  }

  async get<T = unknown>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const tried = new Set<RedditClient>();
    for (;;) {
      const client = this.pick(tried);
      if (!client) throw new Error('No Reddit key available: every key failed to authenticate recently');
      tried.add(client);
      try {
        return await client.get<T>(path, params);
      } catch (e) {
        // Only a failed login takes a key out. A 403/404 on a subreddit is about the subreddit.
        if (e instanceof RedditError && e.path === '/api/v1/access_token') {
          this.downUntil.set(client, Date.now() + KEY_DOWN_MS);
          console.error(`[pool] key ${client.key.slot} can't authenticate (${e.status}); out for 15 min`);
          continue;
        }
        throw e;
      }
    }
  }

  // Least busy key first, then the one whose next slot comes soonest.
  private pick(exclude: Set<RedditClient>): RedditClient | undefined {
    const now = Date.now();
    return this.clients
      .filter((c) => !exclude.has(c) && (this.downUntil.get(c) ?? 0) <= now)
      .sort((a, b) => a.pending - b.pending || a.nextRequestAt - b.nextRequestAt)[0];
  }

  // Budget per key, for the log.
  status(): string {
    const now = Date.now();
    return this.clients
      .map((c) => `k${c.key.slot} ${(this.downUntil.get(c) ?? 0) > now ? 'DOWN' : `${c.remaining} left`}`)
      .join(' · ');
  }
}

// The two requests the collector makes: a board's archive list and one thread. Every request waits for the shared limiter,
// has a timeout and a user agent, and is tried again after a 429 or a 5xx.
import { CHAN_CONFIG } from './config';
import type { Limiter } from './ratelimit';
import { parseArchive, parseCatalog, parseThread } from './transform';
import type { CatalogThread, ChanPost } from './types';

export interface ClientDeps {
  limiter: Limiter;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export type ArchiveResult = { notModified: true } | { notModified: false; ids: number[]; lastModified: string | null };
export type CatalogResult =
  { notModified: true } | { notModified: false; threads: CatalogThread[]; lastModified: string | null };
export type ThreadResult = { gone: true } | { gone: false; posts: ChanPost[] };

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createClient({ limiter, fetchImpl = fetch, sleep = realSleep }: ClientDeps) {
  // The answer of one address: 304 and 404 come back as a status, an error status is thrown, a 429 or 5xx (and a request that
  // fails or times out) is tried again, waiting the Retry-After of the server or 5 s, 10 s, ...
  async function request(
    path: string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; res?: Response }> {
    const { maxAttempts, backoffMs, timeoutMs, userAgent, apiBase } = CHAN_CONFIG;
    for (let attempt = 1; ; attempt++) {
      await limiter.wait();
      let res: Response | undefined;
      let failure = '';
      try {
        res = await fetchImpl(`${apiBase}${path}`, {
          headers: { 'User-Agent': userAgent, ...headers },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        failure = (e as Error).message;
      }
      if (res && (res.ok || res.status === 304 || res.status === 404)) return { status: res.status, res };
      if (res && !RETRY_STATUS.has(res.status)) throw new Error(`4chan ${path}: HTTP ${res.status}`);
      if (attempt >= maxAttempts)
        throw new Error(`4chan ${path}: ${res ? `HTTP ${res.status}` : failure} after ${attempt} tries`);
      const retryAfter = Number(res?.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs * 2 ** (attempt - 1));
    }
  }

  return {
    // The threads the board has archived lately. Pass the Last-Modified of the last answer to get a 304 when nothing changed.
    async getArchive(board: string, ifModifiedSince?: string | null): Promise<ArchiveResult> {
      const { status, res } = await request(
        `/${board}/archive.json`,
        ifModifiedSince ? { 'If-Modified-Since': ifModifiedSince } : {},
      );
      if (status === 304) return { notModified: true };
      if (status === 404) throw new Error(`4chan /${board}/archive.json: not found (does the board keep an archive?)`);
      return {
        notModified: false,
        ids: parseArchive(await res!.json()),
        lastModified: res!.headers.get('last-modified'),
      };
    },

    // Every thread that is alive on the board. Pass the Last-Modified of the last answer to get a 304 when nothing changed.
    async getCatalog(board: string, ifModifiedSince?: string | null): Promise<CatalogResult> {
      const { status, res } = await request(
        `/${board}/catalog.json`,
        ifModifiedSince ? { 'If-Modified-Since': ifModifiedSince } : {},
      );
      if (status === 304) return { notModified: true };
      if (status === 404) throw new Error(`4chan /${board}/catalog.json: not found`);
      return {
        notModified: false,
        threads: parseCatalog(await res!.json()),
        lastModified: res!.headers.get('last-modified'),
      };
    },

    // A thread, whole. `gone` when 4chan answers 404: pruned or deleted before we asked.
    async getThread(board: string, no: number): Promise<ThreadResult> {
      const { status, res } = await request(`/${board}/thread/${no}.json`);
      if (status === 404) return { gone: true };
      return { gone: false, posts: parseThread(await res!.json()) };
    },
  };
}

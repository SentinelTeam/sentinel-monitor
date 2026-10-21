// Small helpers shared by collectors.
import { createHash } from 'node:crypto';

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// Run fn over items with at most `limit` calls in flight. Results keep the input order.
export async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const TRACKING_PARAMS = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|ocid|cmpid)$/i;

// The same article URL in one form: tracking parameters and #fragments removed.
export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    return url.toString();
  } catch {
    return raw.trim();
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// Named and numeric HTML entities decoded (&amp; &#039; &#x27;); one it does not know is left as it is.
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

// Plain text from a snippet of HTML: tags removed, entities decoded, whitespace collapsed.
export function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

// An error as one line, with what caused it. Drizzle wraps a failed query as "Failed query: select …" and keeps the real
// reason (a dropped connection, a timeout, a constraint) in `cause`, which a plain `.message` hides.
export function errorText(e: unknown): string {
  const parts: string[] = [];
  for (let cur: unknown = e, depth = 0; cur instanceof Error && depth < 4; cur = cur.cause, depth++) {
    parts.push(cur.message.split('\n')[0]!.slice(0, 200));
  }
  return parts.join(' ← ') || String(e);
}

// A watchdog for one step of a long-running loop: if it is not disarmed within `minutes`, the process exits so that Docker
// (restart: unless-stopped) starts it again. A step stuck on a dead connection otherwise leaves the service "running" and
// doing nothing. Call the returned function when the step ends.
export function exitIfHung(label: string, minutes: number): () => void {
  const timer = setTimeout(() => {
    console.error(
      `${new Date().toISOString()} ${label} has not finished in ${minutes} min: exiting so Docker restarts it`,
    );
    process.exit(1);
  }, minutes * 60_000);
  return () => clearTimeout(timer);
}

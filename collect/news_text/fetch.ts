// Download one page. Throws with a short reason when it can't be read.
import { TEXT_CONFIG } from './config';

// The address to request: reuters.com and x.com are read through open-source frontends.
export function withFrontend(raw: string): string {
  try {
    const url = new URL(raw);
    const replacement = TEXT_CONFIG.frontends[url.hostname.toLowerCase()];
    if (!replacement) return raw;
    url.hostname = replacement;
    return url.toString();
  } catch {
    return raw;
  }
}

// True for a video or social page, which has no article to read. Subdomains count (m.facebook.com).
// Checked on the original address, before the frontend rewrite.
export function isSkippedHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return TEXT_CONFIG.skipHosts.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

// Only public web pages: the urls come from feeds we don't control, so a feed must not be able to point
// this service at the machine it runs on or at the private network.
export function isPublicHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
    return false;
  if (host.includes(':')) return false; // IPv6 literal
  const ip = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
      return false;
  }
  return true;
}

export async function fetchHtml(url: string): Promise<string> {
  if (!isPublicHttpUrl(url)) throw new Error('not a public web address');
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TEXT_CONFIG.requestTimeoutMs),
    headers: {
      'user-agent': TEXT_CONFIG.userAgent,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      'accept-language': 'en;q=0.9,*;q=0.5',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // A redirect can lead somewhere private too.
  if (!isPublicHttpUrl(res.url)) throw new Error('redirected to a non-public address');
  const type = res.headers.get('content-type') ?? '';
  if (type && !/html|xml/i.test(type)) throw new Error(`not a web page (${type.split(';')[0]})`);

  // Read at most maxPageBytes: a huge file must not fill the memory.
  const reader = res.body?.getReader();
  if (!reader) throw new Error('empty response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < TEXT_CONFIG.maxPageBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  const bytes = Buffer.concat(chunks);
  const charset =
    type.match(/charset=([^;\s]+)/i)?.[1] ??
    bytes
      .subarray(0, 2048)
      .toString('latin1')
      .match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

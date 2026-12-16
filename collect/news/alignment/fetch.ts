// Download a page that lists posts.
import { ALIGNMENT_CONFIG } from './config';

export async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': ALIGNMENT_CONFIG.userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

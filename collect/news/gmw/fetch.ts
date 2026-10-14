// Download the front page of mil.gmw.cn.
import { GMW_CONFIG } from './config';

// Throws on a bad status or an empty page. (fetch undoes the gzip the site sends.)
export async function fetchFrontPage(): Promise<string> {
  const res = await fetch(GMW_CONFIG.frontPageUrl, {
    headers: { 'User-Agent': GMW_CONFIG.userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`GMW front page: HTTP ${res.status}`);
  const html = await res.text();
  if (!html.trim()) throw new Error('GMW front page: empty answer');
  return html;
}

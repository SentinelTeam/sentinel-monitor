// Download the sitemap and the pages of posts.
import { ANTHROPIC_CONFIG } from './config';

async function get(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': ANTHROPIC_CONFIG.userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${new URL(url).pathname}: HTTP ${res.status}`);
  return res.text();
}

export const fetchSitemap = () => get(ANTHROPIC_CONFIG.sitemapUrl);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The pages of these addresses, with a pause between requests. A page that fails comes back as an error, not thrown:
// one bad page must not hide the others.
export async function fetchPages(urls: string[]): Promise<{ url: string; html?: string; error?: string }[]> {
  const out: { url: string; html?: string; error?: string }[] = [];
  for (const [i, url] of urls.entries()) {
    if (i > 0) await sleep(ANTHROPIC_CONFIG.delayBetweenPagesMs);
    try {
      out.push({ url, html: await get(url) });
    } catch (e) {
      out.push({ url, error: (e as Error).message });
    }
  }
  return out;
}

// The text of one article, by the same steps as eye-of-sauron (server/lib/readability/readability.go):
//   1. read reuters.com and x.com through an open-source frontend
//   2. Readability on the page; under 200 characters is not an article
//   3. lynx -dump
// Where it differs: videos and social pages are not requested; Readability runs here, not on a separate service; lynx
// reads the page we already have when there is one; the final text must reach 400 characters; a failure says why.
import { TEXT_CONFIG } from './config';
import { extractPage } from './extract';
import { fetchHtml, isSkippedHost, withFrontend } from './fetch';
import { lynxDump } from './lynx';

// publishedTime is the page's own date, only when Readability read the page (lynx's text has none).
export type ArticleText = { text: string; publishedTime?: string | null } | { why: string };

// What the steps need from outside, so tests can replace them.
export interface Deps {
  fetchHtml: (url: string) => Promise<string>;
  lynxDump: typeof lynxDump;
}
const real: Deps = { fetchHtml, lynxDump };

const clip = (text: string) =>
  text.length > TEXT_CONFIG.maxTextChars ? `${text.slice(0, TEXT_CONFIG.maxTextChars)}…` : text;

export async function getArticleText(articleUrl: string, deps: Deps = real): Promise<ArticleText> {
  if (isSkippedHost(articleUrl)) return { why: 'video or social page' };
  const url = withFrontend(articleUrl);

  const reasons: string[] = [];
  let html: string | null = null;
  try {
    html = await deps.fetchHtml(url);
    const page = extractPage(html, url, TEXT_CONFIG.maxTextChars);
    if (page && page.text.length >= TEXT_CONFIG.readabilityMinChars) return page;
    reasons.push(page ? 'article too short' : 'no article found in the page');
  } catch (e) {
    reasons.push((e as Error).message);
  }

  try {
    const dump = await deps.lynxDump(html ? { html } : { url });
    if (dump.length >= TEXT_CONFIG.minTextChars) return { text: clip(dump) };
    reasons.push('lynx: text too short');
  } catch (e) {
    reasons.push(`lynx: ${(e as Error).message.split('\n')[0]}`);
  }
  return { why: reasons.join('; ') };
}

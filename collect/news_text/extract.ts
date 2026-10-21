// Page HTML → the article's text. Pure code: no network, no database.
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

export interface Extracted {
  text: string;
  // The date the page itself gives (a meta tag or JSON-LD), as written there; null when it gives none. Not parsed here.
  publishedTime: string | null;
}

// Readability picks the main article out of a page (the same code as Firefox's reader view).
// Returns null when the page has no article. Paragraph breaks are kept as blank lines.
export function extractText(html: string, url: string, maxChars: number): string | null {
  return extractPage(html, url, maxChars)?.text ?? null;
}

// The same, with the date the page gives for the article.
export function extractPage(html: string, url: string, maxChars: number): Extracted | null {
  const { document } = parseHTML(html);
  // Readability resolves relative links against the document's URL.
  const base = document.createElement('base');
  base.setAttribute('href', url);
  document.head?.append(base);

  const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
  const text = article?.textContent;
  if (!text) return null;

  const clean = text
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return null;
  return {
    text: clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean,
    publishedTime: article?.publishedTime?.trim() || null,
  };
}

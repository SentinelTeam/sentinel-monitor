// Reading one page of the web for the research tools (analyze/research/tools.ts: read_page): a web page as its article text (Readability, then lynx:
// the readers of the article text service, collect/news_text), or a PDF as its text (`pdftotext`, from poppler-utils). The address may come from a
// model, so only public web addresses are requested, as in collect/news_text/fetch.ts.
import { execFile } from 'node:child_process';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { TEXT_CONFIG } from '../../collect/news_text/config';
import { isPublicHttpUrl, withFrontend } from '../../collect/news_text/fetch';
import { lynxDump } from '../../collect/news_text/lynx';

export interface Page {
  url: string; // where it was read from, after redirects
  title: string;
  text: string; // the whole text we could read, paragraphs apart by blank lines
  kind: 'web page' | 'PDF';
}
// What reading a page does, replaceable so tests need no network. Throws an Error whose message says why the page could not be read.
export type ReadPage = (url: string) => Promise<Page>;

const MAX_BYTES = 20_000_000; // a long report as a PDF is a few MB
const MAX_CHARS = 400_000; // of text kept from one page (a book-length PDF is cut here)
const MIN_CHARS = 200; // less than this is a menu, a cookie notice or a block page, not a text

// Also takes out what Postgres cannot keep in jsonb (a NUL character, half of a surrogate pair): a PDF's text can hold either, and one of them made
// the save of a whole round fail ("unsupported Unicode escape sequence").
const tidy = (text: string) =>
  text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    // eslint-disable-next-line no-control-regex -- the control characters are what is being taken out
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/g, '')
    .replace(/\r/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHARS);

// `pdftotext - -` reads the PDF from stdin and writes its text to stdout.
function pdfText(bytes: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'pdftotext',
      ['-enc', 'UTF-8', '-nopgbrk', '-', '-'],
      { timeout: 60_000, maxBuffer: 50_000_000, encoding: 'utf8' },
      (err, stdout) => {
        if (!err) return resolve(stdout);
        const code = (err as { code?: unknown }).code;
        reject(
          new Error(
            code === 'ENOENT'
              ? 'PDFs cannot be read here (pdftotext is not installed)'
              : 'the PDF could not be read (it may be scanned images, or protected)',
          ),
        );
      },
    );
    child.stdin?.on('error', () => undefined); // pdftotext may stop reading early; the callback reports it
    child.stdin?.end(bytes);
  });
}

// The page's own title: Readability's, else the <title> tag.
const titleOf = (html: string) =>
  (html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();

export const readPage: ReadPage = async (raw) => {
  if (!isPublicHttpUrl(raw)) throw new Error('not a public web address');
  const res = await fetch(withFrontend(raw), {
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
    headers: {
      'user-agent': TEXT_CONFIG.userAgent,
      accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5',
      'accept-language': 'en;q=0.9,*;q=0.5',
    },
  });
  if (!res.ok) throw new Error(`the site answered HTTP ${res.status}`);
  if (!isPublicHttpUrl(res.url)) throw new Error('redirected to a non-public address'); // a redirect can lead somewhere private too
  const type = (res.headers.get('content-type') ?? '').toLowerCase();

  // At most MAX_BYTES: a huge file must not fill the memory.
  const reader = res.body?.getReader();
  if (!reader) throw new Error('empty response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => undefined);
  const bytes = Buffer.concat(chunks);

  if (type.includes('pdf') || bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    const text = tidy(await pdfText(bytes));
    if (text.length < MIN_CHARS) throw new Error('the PDF has no text to read (it may be scanned images)');
    const name = decodeURIComponent(new URL(res.url).pathname.split('/').pop() ?? '') || 'PDF';
    return {
      url: res.url,
      title:
        text
          .split('\n')
          .find((l) => l.trim().length > 8)
          ?.trim()
          .slice(0, 200) ?? name,
      text,
      kind: 'PDF',
    };
  }
  if (type && !/html|xml|text\/plain/.test(type))
    throw new Error(`not a page that can be read (${type.split(';')[0]})`);

  const charset =
    type.match(/charset=([^;\s]+)/)?.[1] ??
    bytes
      .subarray(0, 2048)
      .toString('latin1')
      .match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
    'utf-8';
  let html: string;
  try {
    html = new TextDecoder(charset).decode(bytes);
  } catch {
    html = new TextDecoder('utf-8').decode(bytes);
  }
  if (type.includes('text/plain')) {
    const text = tidy(html);
    if (text.length < MIN_CHARS) throw new Error('the page has almost no text');
    return { url: res.url, title: text.split('\n')[0]!.slice(0, 200), text, kind: 'web page' };
  }

  const { document } = parseHTML(html);
  const base = document.createElement('base');
  base.setAttribute('href', res.url);
  document.head?.append(base);
  const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
  let text = tidy(article?.textContent ?? '');
  if (text.length < TEXT_CONFIG.minTextChars) {
    // Readability found no article (a table of data, a page of links): lynx prints the page as it reads, menus included.
    const dump = tidy(await lynxDump({ html }).catch(() => ''));
    if (dump.length > text.length) text = dump;
  }
  if (text.length < MIN_CHARS)
    throw new Error('no text could be read from the page (it may need a browser, a login or a subscription)');
  return {
    url: res.url,
    title: (article?.title ?? '').trim() || titleOf(html) || new URL(res.url).hostname,
    text,
    kind: 'web page',
  };
};

// lynx, the text-mode browser, as a second reader (eye-of-sauron's fallback too): `lynx -dump -nolist` prints a page as plain text.
// It is a different parser from Readability and reads some pages Readability gives up on. It also prints the menus
// and footers, hence the stricter minimum in article.ts.
import { execFile } from 'node:child_process';
import { TEXT_CONFIG } from './config';

// `source` is either an address (lynx downloads it itself, which also gets past some blocks aimed at our
// requests) or the page we already downloaded (no second request; lynx reads it from stdin).
export type LynxSource = { url: string } | { html: string };

export function lynxDump(source: LynxSource): Promise<string> {
  const args = ['-dump', '-nolist', '-useragent=' + TEXT_CONFIG.userAgent];
  if ('html' in source) args.push('-stdin', '-force_html');
  else args.push(source.url);
  return new Promise((resolve, reject) => {
    const child = execFile(
      'lynx',
      args,
      { timeout: TEXT_CONFIG.lynxTimeoutMs, maxBuffer: 5_000_000, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          const code = (err as { code?: unknown }).code;
          // The message of a failed command repeats the whole command line; say what matters.
          reject(
            new Error(
              code === 'ENOENT'
                ? 'lynx is not installed'
                : typeof code === 'number'
                  ? `lynx exited with code ${code}`
                  : err.killed
                    ? 'lynx timed out'
                    : err.message.split('\n')[0]!,
            ),
          );
        } else resolve(stdout.trim());
      },
    );
    if ('html' in source) child.stdin?.end(source.html);
  });
}

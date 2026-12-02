// Every link from a tracked Markdown file to another file of the repo must lead to a tracked file or folder. A doc that points at a file
// which was moved, renamed or never committed sends its reader nowhere: the root README once sent whoever deploys to such a file.
// Links to the web, to an address inside the same page (#...) and to a site path (/digest) are not checked.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter(Boolean);
const files = new Set(tracked);
const folders = new Set(tracked.flatMap((f) => f.split('/').map((_, i, parts) => parts.slice(0, i).join('/'))));

// The targets of [text](target) and ![alt](target) in one file, without what follows a # or a ?.
export function relativeLinks(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)]
    .map((m) => m[1]!)
    .filter((t) => !/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(t))
    .map((t) => t.replace(/[#?].*$/, ''))
    .filter(Boolean);
}

describe('links between the docs', () => {
  it('finds the links of a page, and leaves the web, anchors and site paths alone', () => {
    const page =
      'See [a](../store/README.md#tests), ![img](img/x.png), [web](https://example.org), [top](#top), [page](/digest).';
    expect(relativeLinks(page)).toEqual(['../store/README.md', 'img/x.png']);
  });

  it('every link from a tracked .md file leads to a tracked file or folder', () => {
    const dead: string[] = [];
    for (const file of tracked.filter((f) => f.endsWith('.md'))) {
      for (const target of relativeLinks(readFileSync(join(ROOT, file), 'utf8'))) {
        const path = normalize(join(dirname(file), decodeURIComponent(target))).replace(/\/$/, '');
        if (!files.has(path) && !folders.has(path)) dead.push(`${file} -> ${target}`);
      }
    }
    expect(dead).toEqual([]);
  });
});

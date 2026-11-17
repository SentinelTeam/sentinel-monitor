// The code of a research tool, read from the repository's own file so that it is never out of date with what the agents really run.
// The pages run from `frontend/` (`pnpm --filter frontend start`) and the whole repository is in the image, so the file is one level up. If it
// cannot be read (another layout), the page says so.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const FILE = 'analyze/research/tools.ts';

export interface ToolSource {
  code: string;
}

// The block `const <variable> = defineTool({ ... });` of one tool, with its line numbers.
export function toolSource(variable: string): ToolSource | null {
  for (const base of [path.resolve(process.cwd(), '..'), process.cwd()]) {
    try {
      const lines = readFileSync(path.join(base, FILE), 'utf8').split('\n');
      const start = lines.findIndex((l) => l.startsWith(`  const ${variable} = defineTool({`));
      if (start < 0) continue;
      const end = lines.findIndex((l, i) => i > start && l === '  });');
      if (end < 0) continue;
      // The block is indented two spaces inside researchTools: take them off for reading.
      const code = lines
        .slice(start, end + 1)
        .map((l) => l.replace(/^ {2}/, ''))
        .join('\n');
      return { code };
    } catch {
      // try the next place
    }
  }
  return null;
}

import type { NextConfig } from 'next';

// Research used to be called Ask. Its old addresses keep working: they are sent to the new ones (a temporary redirect, so it can change again).
const toResearch = [
  { source: '/ask', has: [{ type: 'query' as const, key: 'mode', value: 'research' }], destination: '/research' },
  {
    source: '/ask',
    has: [{ type: 'query' as const, key: 'mode', value: 'list' }],
    destination: '/research?mode=tweets',
  },
  { source: '/ask', destination: '/research?mode=lookup' }, // Event lookup was the first tab, at /ask itself
  { source: '/ask/research/:id', destination: '/research/:id' },
  { source: '/ask/lookup/:id', destination: '/research/lookup/:id' },
  { source: '/ask/:id(\\d+)', destination: '/research/tweets/:id' },
].map((r) => ({ ...r, permanent: false }));

const config: NextConfig = {
  async redirects() {
    return toResearch;
  },
  // `pnpm typecheck` (native tsc 7) is the one type check, and CI runs it before the build.
  // Without this, `next build` would check again with the TypeScript 6 package that only the linter needs.
  typescript: { ignoreBuildErrors: true },
};

export default config;

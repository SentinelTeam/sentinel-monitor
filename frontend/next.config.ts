import type { NextConfig } from 'next';

const config: NextConfig = {
  // `pnpm typecheck` (native tsc 7) is the one type check, and CI runs it before the build.
  // Without this, `next build` would check again with the TypeScript 6 package that only the linter needs.
  typescript: { ignoreBuildErrors: true },
};

export default config;

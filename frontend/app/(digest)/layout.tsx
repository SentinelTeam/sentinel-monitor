// The first digest page (/d/[date]), frozen by `pnpm digest`. Kept as it was while the reading pages are built.
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Sentinel digest' };

export default function DigestLayout({ children }: { children: React.ReactNode }) {
  return children;
}

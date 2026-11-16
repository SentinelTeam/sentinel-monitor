import type { Metadata } from 'next';
import { ResearchPage } from '../../ask/ResearchPage';

export const metadata: Metadata = { title: 'Research' };

export default async function Research({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  return <ResearchPage mode={mode} />;
}

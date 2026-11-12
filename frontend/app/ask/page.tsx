import type { Metadata } from 'next';
import { AskPage } from '../../ask/AskPage';

export const metadata: Metadata = { title: 'Ask' };

export default async function Ask({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  return <AskPage mode={mode} />;
}

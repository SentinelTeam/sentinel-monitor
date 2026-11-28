import type { Metadata } from 'next';
import { DigestPage } from '../../reader/DigestPage';

export const metadata: Metadata = { title: 'Digest' };

// The newest digest. `?source=` shows only the items of one source.
export default async function Digest({ searchParams }: { searchParams: Promise<{ source?: string | string[] }> }) {
  const { source } = await searchParams;
  return <DigestPage source={typeof source === 'string' ? source : undefined} />;
}
